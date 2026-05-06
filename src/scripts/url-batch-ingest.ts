#!/usr/bin/env npx tsx
/**
 * URL Batch Ingestion — downloads PDFs from URLs and ingests them.
 * Uses the shared chunker and embedding pipeline.
 *
 * Usage: npx tsx src/scripts/url-batch-ingest.ts
 */

import fs from 'fs';
import path from 'path';
import https from 'https';
import http from 'http';
import { PDFParse } from 'pdf-parse';
import prisma from '../lib/prisma.js';
import { generateEmbedding } from '../lib/embeddings.js';
import { chunkText } from '../lib/chunker.js';

interface DocEntry {
  url: string;
  title: string;
  manufacturer: string;
  models: string[];
  docType: string;
  tags: string[];
}

const DOCS: DocEntry[] = [
  {
    url: 'https://static-pt.com/modelManual/RATL-SCC_sm.pdf',
    title: 'Rational SCC Line Training/Service Manual',
    manufacturer: 'Rational',
    models: ['SCC61', 'SCC62', 'SCC101', 'SCC102', 'SCC201', 'SCC202'],
    docType: 'manual',
    tags: ['combi_oven', 'gas', 'electric'],
  },
  {
    url: 'https://static-pt.com/modelManual/RATL-CM-E-SERIES_sm.pdf',
    title: 'Rational CombiMaster E-Series Service Manual',
    manufacturer: 'Rational',
    models: ['CM61', 'CM62', 'CM101', 'CM102', 'CM201', 'CM202'],
    docType: 'manual',
    tags: ['combi_oven', 'electric'],
  },
  {
    url: 'http://servicenet.alto-shaam.com/ResourceItems/Combitherm/MN-29247_CT_Elec_Tech_0614.pdf',
    title: 'Alto-Shaam Combitherm Electric Technical Service Manual',
    manufacturer: 'Alto-Shaam',
    models: ['CTP7-20E', 'CTP10-20E', 'CTP20-20E', 'CTC7-20E', 'CTC10-20E'],
    docType: 'manual',
    tags: ['combi_oven', 'electric'],
  },
  {
    url: 'https://www.partstown.com/modelManual/ALT-610ML_spm.pdf',
    title: 'Alto-Shaam Combitherm Gas Installation and Maintenance Manual',
    manufacturer: 'Alto-Shaam',
    models: ['6.10ESG', '10.10ESG', '10.20ESG', '12.18ESG', '7.14ESG', '20.20ESG'],
    docType: 'manual',
    tags: ['combi_oven', 'gas'],
  },
  {
    url: 'https://www.bakedeco.com/images/manuals/Baxter_OV210-series-ovens_manual.pdf',
    title: 'Baxter OV210 Series Rack Oven Operation Manual',
    manufacturer: 'Baxter',
    models: ['OV210G', 'OV210E', 'OV210G-M1B', 'OV210G-M2B'],
    docType: 'manual',
    tags: ['rack_oven', 'gas', 'electric'],
  },
  {
    url: 'https://static-pt.com/modelManual/FM-MH14_spm.pdf',
    title: 'Frymaster H14 Series Electric Fryer Service Manual',
    manufacturer: 'Frymaster',
    models: ['H14', 'H14-2SC', 'H14TC', 'H14SD'],
    docType: 'manual',
    tags: ['fryer', 'electric'],
  },
  {
    url: 'https://www.partstown.com/modelManual/FM-BIMH52_spm.pdf',
    title: 'Frymaster MH52/BIH52 Series Gas Fryer Service Manual',
    manufacturer: 'Frymaster',
    models: ['MH52', 'BIH52', 'MH55'],
    docType: 'manual',
    tags: ['fryer', 'gas'],
  },
  {
    url: 'https://static-pt.com/modelManual/FM-BK1814-SERIES_spm.pdf',
    title: 'Frymaster BK1814 Series Gas Fryer Service Manual',
    manufacturer: 'Frymaster',
    models: ['BK1814', 'BK1814G'],
    docType: 'manual',
    tags: ['fryer', 'gas'],
  },
  {
    url: 'https://turboairinc.com/wp-content/uploads/2020/01/TOM-E-Series.pdf',
    title: 'Turbo Air TOM-E Series Open Display Merchandiser Manual',
    manufacturer: 'Turbo Air',
    models: ['TOM-36E', 'TOM-48E', 'TOM-60E', 'TOM-72E'],
    docType: 'manual',
    tags: ['merchandiser', 'open_display', 'refrigeration'],
  },
];

/** Download a file from a URL, following redirects. Returns the buffer. */
function downloadPdf(url: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    const request = (targetUrl: string, redirects = 0) => {
      if (redirects > 5) return reject(new Error('Too many redirects'));
      client.get(targetUrl, { headers: { 'User-Agent': 'IronCopilot/1.0' } }, (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          const location = res.headers.location.startsWith('http')
            ? res.headers.location
            : new URL(res.headers.location, targetUrl).href;
          const nextClient = location.startsWith('https') ? https : http;
          // Switch client if protocol changed
          nextClient.get(location, { headers: { 'User-Agent': 'IronCopilot/1.0' } }, (res2) => {
            if (res2.statusCode && res2.statusCode >= 300 && res2.statusCode < 400 && res2.headers.location) {
              request(res2.headers.location.startsWith('http') ? res2.headers.location : new URL(res2.headers.location, location).href, redirects + 2);
              return;
            }
            if (res2.statusCode !== 200) return reject(new Error(`HTTP ${res2.statusCode}`));
            const chunks: Buffer[] = [];
            res2.on('data', (c) => chunks.push(c));
            res2.on('end', () => resolve(Buffer.concat(chunks)));
            res2.on('error', reject);
          }).on('error', reject);
          return;
        }
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      }).on('error', reject);
    };
    request(url);
  });
}

async function ingestFromBuffer(
  pdfBuffer: Buffer,
  entry: DocEntry
): Promise<{ documentId: string; pages: number; chunks: number }> {
  const parser = new PDFParse({ data: new Uint8Array(pdfBuffer) });
  const textResult = await parser.getText();

  const pageCount = textResult.total;
  const rawText = textResult.text;
  const pageTexts = textResult.pages.map((p: any) => p.text);

  if (!rawText || rawText.trim().length < 50) {
    await parser.destroy();
    throw new Error(`No extractable text (${rawText?.length || 0} chars) — may be scanned/image PDF`);
  }

  const textChunks = chunkText(rawText, pageCount, pageTexts);

  const fileName = entry.url.split('/').pop() || 'document.pdf';
  const doc = await prisma.document.create({
    data: {
      title: entry.title,
      docType: entry.docType,
      manufacturer: entry.manufacturer,
      modelNumbers: entry.models,
      sourceUrl: entry.url,
      fileName,
      pageCount,
      tags: entry.tags,
    },
  });

  const batchSize = 5;
  for (let i = 0; i < textChunks.length; i += batchSize) {
    const batch = textChunks.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (chunk) => ({
        chunk,
        embedding: await generateEmbedding(chunk.content),
      }))
    );

    for (const { chunk, embedding } of results) {
      const vectorStr = `[${embedding.join(',')}]`;
      const chunkId = `${doc.id}_chunk_${chunk.chunkIndex}`;
      await prisma.$executeRawUnsafe(
        `INSERT INTO document_chunks (id, document_id, content, chunk_index, page_number, section, embedding, token_count, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::vector, $8, NOW())`,
        chunkId, doc.id, chunk.content, chunk.chunkIndex,
        chunk.pageNumber, chunk.section, vectorStr, chunk.tokenCount
      );
    }

    process.stdout.write(`    Embeddings: ${Math.min(i + batchSize, textChunks.length)}/${textChunks.length}\r`);
  }

  await parser.destroy();
  return { documentId: doc.id, pages: pageCount, chunks: textChunks.length };
}

async function main() {
  console.log(`URL Batch Ingestion: ${DOCS.length} document(s)\n`);
  console.log('='.repeat(70));

  const results: { title: string; ok: boolean; pages?: number; chunks?: number; error?: string }[] = [];

  for (let i = 0; i < DOCS.length; i++) {
    const entry = DOCS[i];
    console.log(`\n[${i + 1}/${DOCS.length}] ${entry.title}`);
    console.log(`    URL: ${entry.url}`);

    // Download
    let pdfBuffer: Buffer;
    try {
      process.stdout.write('    Downloading... ');
      pdfBuffer = await downloadPdf(entry.url);
      const kb = Math.round(pdfBuffer.length / 1024);
      console.log(`${kb} KB`);

      // Validate it's a PDF
      const header = pdfBuffer.subarray(0, 5).toString();
      if (header !== '%PDF-') {
        console.log(`    SKIP: Not a valid PDF (header: ${header})`);
        results.push({ title: entry.title, ok: false, error: `Not a valid PDF (got ${kb}KB, header: ${header})` });
        continue;
      }
    } catch (err: any) {
      console.log(`FAILED: ${err.message}`);
      results.push({ title: entry.title, ok: false, error: `Download failed: ${err.message}` });
      continue;
    }

    // Ingest
    try {
      const result = await ingestFromBuffer(pdfBuffer, entry);
      console.log(`    Pages: ${result.pages} | Chunks: ${result.chunks} | ID: ${result.documentId}`);
      console.log(`    Done.`);
      results.push({ title: entry.title, ok: true, pages: result.pages, chunks: result.chunks });
    } catch (err: any) {
      console.log(`    FAILED: ${err.message}`);
      results.push({ title: entry.title, ok: false, error: err.message });
    }
  }

  // Summary
  console.log('\n' + '='.repeat(70));
  console.log('BATCH COMPLETE\n');

  const ok = results.filter(r => r.ok);
  const failed = results.filter(r => !r.ok);

  console.log(`  Succeeded: ${ok.length}/${results.length}`);
  if (ok.length > 0) {
    const totalChunks = ok.reduce((s, r) => s + (r.chunks || 0), 0);
    const totalPages = ok.reduce((s, r) => s + (r.pages || 0), 0);
    console.log(`  Total pages: ${totalPages}`);
    console.log(`  Total chunks: ${totalChunks}`);
  }

  if (failed.length > 0) {
    console.log(`\n  Failed (${failed.length}):`);
    failed.forEach(f => console.log(`    - ${f.title}: ${f.error}`));
  }
}

main()
  .catch((e) => {
    console.error('Fatal:', e.message || e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
