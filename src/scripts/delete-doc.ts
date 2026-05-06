/**
 * Delete a single document by ID. Cascade removes chunks + pages.
 * Note: orphans R2 page objects — clean those manually if desired.
 *
 * Run: tsx src/scripts/delete-doc.ts <doc-id>
 */
import prisma from '../lib/prisma.js';

async function main() {
  const id = process.argv[2];
  if (!id) {
    console.error('Usage: tsx src/scripts/delete-doc.ts <doc-id>');
    process.exit(1);
  }

  const doc = await prisma.document.findUnique({ where: { id } });
  if (!doc) {
    console.error(`Document not found: ${id}`);
    process.exit(1);
  }

  await prisma.document.delete({ where: { id } });
  console.log(`Deleted: ${doc.title} (${id})`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
