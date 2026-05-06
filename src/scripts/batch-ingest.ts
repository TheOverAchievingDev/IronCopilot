#!/usr/bin/env npx tsx
/**
 * Batch Document Ingestion
 *
 * Reads a JSON manifest listing multiple documents with metadata and file paths,
 * then ingests them all sequentially.
 *
 * Usage:
 *   npx tsx src/scripts/batch-ingest.ts manifest.json
 *
 * Manifest format (JSON):
 * [
 *   {
 *     "filePath": "./manuals/pitco-ssh55-service.pdf",
 *     "title": "Pitco SSH55 Service Manual",
 *     "manufacturer": "Pitco",
 *     "docType": "manual",
 *     "modelNumbers": ["SSH55", "SSH75"],
 *     "tags": ["fryer", "gas", "floor-model"],
 *     "sourceUrl": "https://example.com/pitco-ssh55.pdf"
 *   },
 *   ...
 * ]
 */

import fs from 'fs';
import path from 'path';
import prisma from '../lib/prisma.js';
import { ingestDocument } from './ingest-document.js';

interface ManifestEntry {
  filePath: string;
  title: string;
  manufacturer?: string;
  docType: string;
  modelNumbers?: string[];
  tags?: string[];
  sourceUrl?: string;
}

async function main() {
  const manifestPath = process.argv[2];

  if (!manifestPath) {
    console.error('Usage: npx tsx src/scripts/batch-ingest.ts <manifest.json>');
    console.error('\nManifest format:');
    console.error(JSON.stringify([{
      filePath: './manuals/example.pdf',
      title: 'Example Service Manual',
      manufacturer: 'ExampleCo',
      docType: 'manual',
      modelNumbers: ['MODEL-A'],
      tags: ['example'],
    }], null, 2));
    process.exit(1);
  }

  if (!fs.existsSync(manifestPath)) {
    console.error(`Manifest file not found: ${manifestPath}`);
    process.exit(1);
  }

  const rawManifest = fs.readFileSync(path.resolve(manifestPath), 'utf-8');
  let entries: ManifestEntry[];

  try {
    entries = JSON.parse(rawManifest);
  } catch {
    console.error('Error: manifest file is not valid JSON.');
    process.exit(1);
  }

  if (!Array.isArray(entries) || entries.length === 0) {
    console.error('Error: manifest must be a non-empty JSON array.');
    process.exit(1);
  }

  // Validate entries before starting
  const errors: string[] = [];
  entries.forEach((entry, i) => {
    if (!entry.filePath) errors.push(`Entry ${i}: missing filePath`);
    if (!entry.title) errors.push(`Entry ${i}: missing title`);
    if (!entry.docType) errors.push(`Entry ${i}: missing docType`);
    if (entry.filePath && !fs.existsSync(entry.filePath)) {
      errors.push(`Entry ${i}: file not found: ${entry.filePath}`);
    }
  });

  if (errors.length > 0) {
    console.error('Manifest validation errors:');
    errors.forEach(e => console.error(`  - ${e}`));
    process.exit(1);
  }

  console.log(`Batch ingestion: ${entries.length} document(s)\n`);
  console.log('='.repeat(60));

  const results: { title: string; success: boolean; chunks?: number; error?: string }[] = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    console.log(`\n[${i + 1}/${entries.length}] ${entry.title}`);
    console.log('-'.repeat(60));

    try {
      const result = await ingestDocument({
        filePath: entry.filePath,
        title: entry.title,
        manufacturer: entry.manufacturer,
        docType: entry.docType,
        modelNumbers: entry.modelNumbers || [],
        tags: entry.tags || [],
        sourceUrl: entry.sourceUrl,
      });

      results.push({ title: entry.title, success: true, chunks: result.chunks });
    } catch (err: any) {
      console.error(`  FAILED: ${err.message}`);
      results.push({ title: entry.title, success: false, error: err.message });
    }
  }

  // Summary
  console.log('\n' + '='.repeat(60));
  console.log('BATCH INGESTION COMPLETE\n');

  const succeeded = results.filter(r => r.success);
  const failed = results.filter(r => !r.success);

  console.log(`  Succeeded: ${succeeded.length}/${results.length}`);
  if (succeeded.length > 0) {
    const totalChunks = succeeded.reduce((sum, r) => sum + (r.chunks || 0), 0);
    console.log(`  Total chunks: ${totalChunks}`);
  }

  if (failed.length > 0) {
    console.log(`\n  Failed (${failed.length}):`);
    failed.forEach(f => console.log(`    - ${f.title}: ${f.error}`));
  }
}

main()
  .catch((e) => {
    console.error('Batch ingestion failed:', e.message || e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
