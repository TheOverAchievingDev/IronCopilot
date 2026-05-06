import https from 'https';
import http from 'http';
import { createHash } from 'crypto';
import prisma from './prisma.js';
import { generateEmbedding } from './embeddings.js';
import { chunkText } from './chunker.js';
import { renderPdfPagesToPng } from './pdf-render.js';
import { isR2Configured, uploadToR2 } from './r2.js';

export interface IngestOptions {
  title: string;
  manufacturer?: string | null;
  docType?: string | null;
  modelNumbers?: string[];
  tags?: string[];
  sourceUrl?: string | null;
  fileName?: string | null;
  /** Set to false to skip page rendering even when R2 is configured. Default: true. */
  renderPages?: boolean;
}

export interface IngestResult {
  documentId: string;
  title: string;
  pages: number;
  chunks: number;
  pageImages?: number;
  duplicate?: boolean;
}

function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

/** Download a PDF from a URL, following up to 5 redirects. */
export function downloadPdf(url: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const get = (targetUrl: string, redirectCount = 0) => {
      if (redirectCount > 5) return reject(new Error('Too many redirects'));
      const client = targetUrl.startsWith('https') ? https : http;
      client.get(targetUrl, { headers: { 'User-Agent': 'IronCopilot/1.0' } }, (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          const next = res.headers.location.startsWith('http')
            ? res.headers.location
            : new URL(res.headers.location, targetUrl).href;
          return get(next, redirectCount + 1);
        }
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode} from ${targetUrl}`));
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      }).on('error', reject);
    };
    get(url);
  });
}

/**
 * Parse a PDF buffer, chunk it, embed the chunks, and persist.
 * Returns the new document ID and chunk count.
 */
export async function ingestPdfBuffer(
  pdfBuffer: Buffer,
  options: IngestOptions,
): Promise<IngestResult> {
  const header = pdfBuffer.subarray(0, 5).toString();
  if (header !== '%PDF-') {
    throw new Error(`Not a valid PDF (header: "${header}", size: ${pdfBuffer.length} bytes)`);
  }

  // Content-hash dedup: skip if a document with this exact PDF already exists
  const contentHash = sha256Hex(pdfBuffer);
  const existing = await prisma.document.findUnique({ where: { contentHash } });
  if (existing) {
    const chunkCount = await prisma.documentChunk.count({ where: { documentId: existing.id } });
    return {
      documentId: existing.id,
      title: existing.title,
      pages: existing.pageCount ?? 0,
      chunks: chunkCount,
      duplicate: true,
    };
  }

  // Lazy import to avoid startup cost
  const { PDFParse } = await import('pdf-parse');
  const parser = new PDFParse({ data: new Uint8Array(pdfBuffer) });

  try {
    const textResult = await parser.getText();
    const pageCount = textResult.total;
    const rawText = textResult.text;
    const pageTexts = textResult.pages.map((p: any) => p.text);

    if (!rawText || rawText.trim().length < 50) {
      throw new Error(
        `PDF has no extractable text (${rawText?.length || 0} chars). It may be a scanned image — OCR not yet supported.`,
      );
    }

    const textChunks = chunkText(rawText, pageCount, pageTexts);

    const doc = await prisma.document.create({
      data: {
        title: options.title,
        docType: options.docType || 'manual',
        manufacturer: options.manufacturer || null,
        modelNumbers: options.modelNumbers || [],
        sourceUrl: options.sourceUrl || null,
        fileName: options.fileName || null,
        pageCount,
        contentHash,
        tags: options.tags || [],
      },
    });

    const batchSize = 5;
    for (let i = 0; i < textChunks.length; i += batchSize) {
      const batch = textChunks.slice(i, i + batchSize);
      const results = await Promise.all(
        batch.map(async (chunk) => ({
          chunk,
          embedding: await generateEmbedding(chunk.content),
        })),
      );

      for (const { chunk, embedding } of results) {
        const vectorStr = `[${embedding.join(',')}]`;
        const chunkId = `${doc.id}_chunk_${chunk.chunkIndex}`;
        await prisma.$executeRawUnsafe(
          `INSERT INTO document_chunks (id, document_id, content, chunk_index, page_number, section, embedding, token_count, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7::vector, $8, NOW())`,
          chunkId,
          doc.id,
          chunk.content,
          chunk.chunkIndex,
          chunk.pageNumber,
          chunk.section,
          vectorStr,
          chunk.tokenCount,
        );
      }
    }

    // Page rendering: render PDFs to PNG, upload to R2, persist URLs.
    // Runs after chunks are saved so the doc is searchable as soon as embeddings finish;
    // rendering failures don't kill the ingest.
    let pageImageCount = 0;
    const wantRender = options.renderPages !== false && isR2Configured();
    if (wantRender) {
      try {
        const rendered = await renderPdfPagesToPng(pdfBuffer);
        const uploadConcurrency = 4;
        for (let i = 0; i < rendered.length; i += uploadConcurrency) {
          const batch = rendered.slice(i, i + uploadConcurrency);
          const uploaded = await Promise.all(
            batch.map(async (p) => {
              const key = `documents/${doc.id}/page-${String(p.pageNumber).padStart(4, '0')}.png`;
              const url = await uploadToR2(key, p.png, 'image/png');
              return { p, url };
            }),
          );
          await prisma.documentPage.createMany({
            data: uploaded.map(({ p, url }) => ({
              documentId: doc.id,
              pageNumber: p.pageNumber,
              imageUrl: url,
              byteSize: p.png.length,
            })),
            skipDuplicates: true,
          });
          pageImageCount += uploaded.length;
        }
      } catch (renderErr: any) {
        console.error(`[ingest-pdf] Page rendering failed for doc ${doc.id}: ${renderErr.message}`);
      }
    }

    return {
      documentId: doc.id,
      title: options.title,
      pages: pageCount,
      chunks: textChunks.length,
      pageImages: pageImageCount,
    };
  } finally {
    await parser.destroy();
  }
}

/** Download a PDF from a URL and ingest it. */
export async function ingestPdfFromUrl(
  url: string,
  options: Omit<IngestOptions, 'sourceUrl' | 'fileName'> & { fileName?: string },
): Promise<IngestResult> {
  const pdfBuffer = await downloadPdf(url);
  const derivedFileName =
    options.fileName || url.split('/').pop()?.split('?')[0] || 'document.pdf';
  return ingestPdfBuffer(pdfBuffer, {
    ...options,
    sourceUrl: url,
    fileName: derivedFileName,
  });
}
