#!/usr/bin/env npx tsx
/**
 * Document Ingestion CLI
 *
 * Extracts text from a PDF, chunks it with overlap, generates embeddings,
 * and stores everything in the Document + DocumentChunk tables.
 *
 * Usage:
 *   npx tsx src/scripts/ingest-document.ts ./manuals/pitco-ssh55.pdf \
 *     --title "Pitco SSH55 Service Manual" \
 *     --manufacturer Pitco \
 *     --doc-type manual \
 *     --model-numbers SSH55,SSH75 \
 *     --tags fryer,gas,floor-model
 */

import fs from 'fs';
import path from 'path';
import { PDFParse } from 'pdf-parse';
import prisma from '../lib/prisma.js';
import { generateEmbedding } from '../lib/embeddings.js';

// ── Arg parsing ──────────────────────────────────────────────

interface IngestOptions {
  filePath: string;
  title: string;
  manufacturer?: string;
  docType: string;
  modelNumbers: string[];
  tags: string[];
  sourceUrl?: string;
}

export function parseArgs(argv: string[]): IngestOptions {
  const args = argv.slice(2); // strip node + script path
  const filePath = args.find(a => !a.startsWith('--'));
  if (!filePath) {
    console.error('Usage: npx tsx src/scripts/ingest-document.ts <pdf-path> --title "..." --doc-type manual [options]');
    console.error('\nRequired:');
    console.error('  <pdf-path>           Path to PDF file');
    console.error('  --title              Document title');
    console.error('  --doc-type           manual | bulletin | wiring_diagram | spec_sheet | tech_tip');
    console.error('\nOptional:');
    console.error('  --manufacturer       Manufacturer name');
    console.error('  --model-numbers      Comma-separated model numbers');
    console.error('  --tags               Comma-separated tags');
    console.error('  --source-url         R2 or external URL to original file');
    process.exit(1);
  }

  function getFlag(name: string): string | undefined {
    const idx = args.indexOf(`--${name}`);
    if (idx === -1 || idx + 1 >= args.length) return undefined;
    return args[idx + 1];
  }

  const title = getFlag('title');
  const docType = getFlag('doc-type');
  if (!title || !docType) {
    console.error('Error: --title and --doc-type are required.');
    process.exit(1);
  }

  return {
    filePath,
    title,
    manufacturer: getFlag('manufacturer'),
    docType,
    modelNumbers: getFlag('model-numbers')?.split(',').map(s => s.trim()).filter(Boolean) || [],
    tags: getFlag('tags')?.split(',').map(s => s.trim()).filter(Boolean) || [],
    sourceUrl: getFlag('source-url'),
  };
}

// ── Text chunking ────────────────────────────────────────────

interface TextChunk {
  content: string;
  chunkIndex: number;
  pageNumber: number | null;
  section: string | null;
  tokenCount: number;
}

/** Rough token count — ~4 chars per token for English technical text */
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Split extracted PDF text into chunks targeting ~500 tokens with ~50 token overlap.
 * Strategy:
 *  1. Split into pages (pdf-parse inserts \n\n between pages, we track page boundaries)
 *  2. Within each page, detect section headings (ALL CAPS lines, numbered sections)
 *  3. Split on paragraph boundaries (double newline)
 *  4. Merge small paragraphs up to target size, split large ones
 *  5. Add overlap from the end of the previous chunk
 */
export function chunkText(
  fullText: string,
  pageCount: number,
  pageTexts?: string[],
  targetTokens = 500,
  overlapTokens = 50
): TextChunk[] {
  const chunks: TextChunk[] = [];
  let chunkIndex = 0;

  // Use per-page texts from parser if available, otherwise split heuristically
  const pages = pageTexts && pageTexts.length > 0 ? pageTexts : splitIntoPages(fullText, pageCount);

  let previousTail = ''; // overlap text carried from previous chunk

  for (let pageIdx = 0; pageIdx < pages.length; pageIdx++) {
    const pageNum = pageIdx + 1;
    const pageText = pages[pageIdx].trim();
    if (!pageText) continue;

    // Split page into paragraphs
    const paragraphs = pageText.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);

    let currentContent = previousTail;
    let currentSection: string | null = null;

    for (const para of paragraphs) {
      // Detect section headings: ALL CAPS lines, or lines starting with numbers like "4.3"
      const headingMatch = para.match(/^([A-Z][A-Z0-9 \-\/&]{4,})$/m)
        || para.match(/^(\d+\.[\d.]* .+)$/m);

      if (headingMatch) {
        currentSection = headingMatch[1].trim();
      }

      const combined = currentContent ? `${currentContent}\n\n${para}` : para;
      const tokens = estimateTokens(combined);

      if (tokens > targetTokens && currentContent) {
        // Flush current chunk
        chunks.push({
          content: currentContent.trim(),
          chunkIndex: chunkIndex++,
          pageNumber: pageNum,
          section: currentSection,
          tokenCount: estimateTokens(currentContent),
        });

        // Compute overlap from the tail of what we just flushed
        previousTail = extractOverlap(currentContent, overlapTokens);
        currentContent = previousTail ? `${previousTail}\n\n${para}` : para;
      } else if (tokens > targetTokens * 1.5 && !currentContent) {
        // Single paragraph is too large — force-split it
        const subChunks = forceSplitParagraph(para, targetTokens, overlapTokens);
        for (const sub of subChunks) {
          chunks.push({
            content: sub.trim(),
            chunkIndex: chunkIndex++,
            pageNumber: pageNum,
            section: currentSection,
            tokenCount: estimateTokens(sub),
          });
        }
        previousTail = extractOverlap(subChunks[subChunks.length - 1], overlapTokens);
        currentContent = '';
      } else {
        currentContent = combined;
      }
    }

    // Flush remaining content from this page
    if (currentContent.trim() && currentContent.trim() !== previousTail.trim()) {
      const tokens = estimateTokens(currentContent);
      if (tokens > targetTokens) {
        // Over target — flush and carry overlap
        chunks.push({
          content: currentContent.trim(),
          chunkIndex: chunkIndex++,
          pageNumber: pageNum,
          section: currentSection,
          tokenCount: tokens,
        });
        previousTail = extractOverlap(currentContent, overlapTokens);
      } else {
        // Under target — carry forward to next page
        previousTail = currentContent;
        continue;
      }
    }

    // Reset carry if we flushed
    if (currentContent.trim() === previousTail.trim()) {
      // Content is just the overlap carry — let it accumulate
    } else {
      previousTail = extractOverlap(currentContent, overlapTokens);
    }
  }

  // Flush any remaining carried content
  if (previousTail.trim()) {
    const alreadyFlushed = chunks.length > 0 && chunks[chunks.length - 1].content.endsWith(previousTail.trim());
    if (!alreadyFlushed) {
      chunks.push({
        content: previousTail.trim(),
        chunkIndex: chunkIndex++,
        pageNumber: pages.length,
        section: null,
        tokenCount: estimateTokens(previousTail),
      });
    }
  }

  return chunks;
}

/** Split full text into approximate page segments */
function splitIntoPages(text: string, pageCount: number): string[] {
  // pdf-parse uses form feed characters between pages
  if (text.includes('\f')) {
    return text.split('\f');
  }
  // Fallback: split proportionally
  if (pageCount <= 1) return [text];

  const avgLen = Math.ceil(text.length / pageCount);
  const pages: string[] = [];
  for (let i = 0; i < pageCount; i++) {
    const start = i * avgLen;
    const end = Math.min((i + 1) * avgLen, text.length);
    // Try to break at a paragraph boundary near the target
    let breakPoint = text.lastIndexOf('\n\n', end);
    if (breakPoint <= start) breakPoint = end;
    pages.push(text.slice(start, breakPoint));
  }
  return pages;
}

/** Extract the last ~N tokens of text for overlap */
function extractOverlap(text: string, overlapTokens: number): string {
  const charTarget = overlapTokens * 4;
  if (text.length <= charTarget) return text;
  // Try to break at a sentence boundary
  const tail = text.slice(-charTarget);
  const sentenceBreak = tail.indexOf('. ');
  if (sentenceBreak > 0 && sentenceBreak < charTarget / 2) {
    return tail.slice(sentenceBreak + 2);
  }
  return tail;
}

/** Force-split an oversized paragraph into smaller chunks */
function forceSplitParagraph(text: string, targetTokens: number, overlapTokens: number): string[] {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const result: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    const combined = current ? `${current} ${sentence}` : sentence;
    if (estimateTokens(combined) > targetTokens && current) {
      result.push(current);
      const overlap = extractOverlap(current, overlapTokens);
      current = overlap ? `${overlap} ${sentence}` : sentence;
    } else {
      current = combined;
    }
  }
  if (current) result.push(current);
  return result;
}

// ── Main ingestion function ──────────────────────────────────

export async function ingestDocument(options: IngestOptions): Promise<{ documentId: string; chunks: number }> {
  const { filePath, title, manufacturer, docType, modelNumbers, tags, sourceUrl } = options;

  console.log(`Ingesting "${title}"...`);

  // Read and parse PDF using pdf-parse v2 API
  const pdfBuffer = fs.readFileSync(path.resolve(filePath));
  const parser = new PDFParse({ data: new Uint8Array(pdfBuffer) });
  const textResult = await parser.getText();

  const pageCount = textResult.total;
  const rawText = textResult.text;
  // Per-page text array for accurate page number tracking
  const pageTexts = textResult.pages.map(p => p.text);

  if (!rawText || rawText.trim().length < 50) {
    throw new Error(`PDF has no extractable text (${rawText?.length || 0} chars). It may be a scanned image — OCR not supported yet.`);
  }

  console.log(`  Extracted ${pageCount} pages, ${rawText.length} chars`);

  // Chunk the text using per-page text from the parser
  const textChunks = chunkText(rawText, pageCount, pageTexts);

  await parser.destroy();
  console.log(`  Created ${textChunks.length} chunks`);

  // Create Document record
  const doc = await prisma.document.create({
    data: {
      title,
      docType,
      manufacturer: manufacturer || null,
      modelNumbers,
      sourceUrl: sourceUrl || null,
      fileName: path.basename(filePath),
      pageCount,
      tags,
    },
  });

  // Generate embeddings and create chunks
  let embeddingsGenerated = 0;
  const batchSize = 5; // Process 5 chunks at a time to avoid rate limits

  for (let i = 0; i < textChunks.length; i += batchSize) {
    const batch = textChunks.slice(i, i + batchSize);

    const embeddingPromises = batch.map(async (chunk) => {
      const embedding = await generateEmbedding(chunk.content);
      embeddingsGenerated++;
      return { chunk, embedding };
    });

    const results = await Promise.all(embeddingPromises);

    // Insert chunks with embeddings via raw SQL (Prisma can't handle vector type directly)
    for (const { chunk, embedding } of results) {
      const vectorStr = `[${embedding.join(',')}]`;
      const id = `${doc.id}_chunk_${chunk.chunkIndex}`;

      await prisma.$executeRawUnsafe(
        `INSERT INTO document_chunks (id, document_id, content, chunk_index, page_number, section, embedding, token_count, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::vector, $8, NOW())`,
        id,
        doc.id,
        chunk.content,
        chunk.chunkIndex,
        chunk.pageNumber,
        chunk.section,
        vectorStr,
        chunk.tokenCount
      );
    }

    // Progress indicator
    const processed = Math.min(i + batchSize, textChunks.length);
    process.stdout.write(`  Embeddings: ${processed}/${textChunks.length}\r`);
  }

  console.log(`  Generated ${embeddingsGenerated} embeddings`);
  console.log(`  Document ID: ${doc.id}`);
  console.log(`Done.\n`);

  return { documentId: doc.id, chunks: textChunks.length };
}

// ── CLI entry point ──────────────────────────────────────────

async function main() {
  const options = parseArgs(process.argv);

  if (!fs.existsSync(options.filePath)) {
    console.error(`File not found: ${options.filePath}`);
    process.exit(1);
  }

  const result = await ingestDocument(options);
  console.log(`Summary: ${result.chunks} chunks stored for document ${result.documentId}`);
}

// Only run CLI when this file is the entry point (not when imported by batch-ingest)
const isDirectRun = process.argv[1]?.replace(/\\/g, '/').includes('ingest-document');
if (isDirectRun) {
  main()
    .catch((e) => {
      console.error('Ingestion failed:', e.message || e);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
