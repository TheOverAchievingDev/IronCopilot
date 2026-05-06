/**
 * Backfill content_hash + page images for existing documents that have a sourceUrl.
 *
 * Skips:
 *   - Documents without a sourceUrl (uploaded via /upload — original bytes lost)
 *   - Documents that already have page images
 *
 * Run: tsx src/scripts/backfill-pages.ts                 (dry run, lists candidates)
 *      tsx src/scripts/backfill-pages.ts --execute       (perform the backfill)
 *      tsx src/scripts/backfill-pages.ts --execute --id <docId>  (single doc)
 */
import { createHash } from 'crypto';
import prisma from '../lib/prisma.js';
import { downloadPdf } from '../lib/ingest-pdf.js';
import { renderPdfPagesToPng } from '../lib/pdf-render.js';
import { isR2Configured, uploadToR2 } from '../lib/r2.js';

function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

async function main() {
  const args = process.argv.slice(2);
  const execute = args.includes('--execute');
  const idIdx = args.indexOf('--id');
  const onlyId = idIdx >= 0 ? args[idIdx + 1] : null;

  if (!isR2Configured()) {
    console.error('R2 env vars not set. Aborting.');
    process.exit(1);
  }

  const where: any = {
    sourceUrl: { not: null },
    pages: { none: {} }, // skip docs that already have page images
  };
  if (onlyId) where.id = onlyId;

  const docs = await prisma.document.findMany({
    where,
    select: { id: true, title: true, sourceUrl: true, contentHash: true, pageCount: true },
  });

  console.log(`Found ${docs.length} candidate doc(s):\n`);
  for (const d of docs) {
    console.log(`  ${d.id} | ${d.title.slice(0, 60)} | ${d.sourceUrl}`);
  }

  if (!execute) {
    console.log('\nDry run. Re-run with --execute to backfill.');
    return;
  }

  let succeeded = 0;
  let skipped = 0;
  let failed = 0;

  for (const doc of docs) {
    console.log(`\n[${doc.id}] ${doc.title}`);
    if (!doc.sourceUrl) {
      console.log('  No sourceUrl — skipping');
      skipped++;
      continue;
    }
    try {
      console.log(`  Downloading ${doc.sourceUrl}`);
      const pdfBuffer = await downloadPdf(doc.sourceUrl);
      const contentHash = sha256Hex(pdfBuffer);

      // If contentHash already exists on a different doc, that means the OTHER doc already
      // got the page images backfilled. Skip this one to avoid the unique constraint.
      const collision = await prisma.document.findUnique({ where: { contentHash } });
      if (collision && collision.id !== doc.id) {
        console.log(`  Hash collision with doc ${collision.id} — skipping`);
        skipped++;
        continue;
      }

      console.log('  Rendering pages...');
      const rendered = await renderPdfPagesToPng(pdfBuffer);
      console.log(`  Rendered ${rendered.length} pages, uploading to R2...`);

      const concurrency = 4;
      let uploadedCount = 0;
      for (let i = 0; i < rendered.length; i += concurrency) {
        const batch = rendered.slice(i, i + concurrency);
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
        uploadedCount += uploaded.length;
        process.stdout.write(`\r  Uploaded ${uploadedCount}/${rendered.length}`);
      }
      process.stdout.write('\n');

      // Persist the content hash so future re-ingests dedup correctly
      await prisma.document.update({
        where: { id: doc.id },
        data: { contentHash },
      });

      console.log(`  Done. Hash: ${contentHash.slice(0, 16)}…`);
      succeeded++;
    } catch (err: any) {
      console.error(`  Failed: ${err.message}`);
      failed++;
    }
  }

  console.log(`\nBackfill complete: ${succeeded} succeeded, ${skipped} skipped, ${failed} failed.`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
