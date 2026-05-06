import { execFile } from 'child_process';
import { promisify } from 'util';
import { mkdtemp, writeFile, readFile, readdir, rm } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';

const execFileP = promisify(execFile);

export interface RenderedPage {
  pageNumber: number;
  png: Buffer;
}

/**
 * Render every page of a PDF buffer to PNG using poppler's `pdftoppm`.
 * Requires `poppler_utils` to be available on PATH (installed via nixpacks.toml).
 *
 * Default 150 DPI is a good balance: legible diagrams + reasonable file size
 * (~150-400KB per page for a typical service manual).
 */
export async function renderPdfPagesToPng(
  pdfBuffer: Buffer,
  options: { dpi?: number } = {},
): Promise<RenderedPage[]> {
  const dpi = options.dpi ?? 150;
  const workDir = await mkdtemp(path.join(tmpdir(), 'pdf-render-'));

  try {
    const pdfPath = path.join(workDir, 'in.pdf');
    await writeFile(pdfPath, pdfBuffer);

    // pdftoppm produces files like "page-001.png", "page-002.png", ...
    // -r <dpi>: resolution; -png: output format; last arg: output prefix
    await execFileP('pdftoppm', [
      '-r',
      String(dpi),
      '-png',
      pdfPath,
      path.join(workDir, 'page'),
    ], { maxBuffer: 50 * 1024 * 1024 });

    const files = (await readdir(workDir))
      .filter((f) => /^page-\d+\.png$/.test(f))
      .sort();

    const pages: RenderedPage[] = [];
    for (const f of files) {
      const match = f.match(/^page-(\d+)\.png$/);
      if (!match) continue;
      const pageNumber = parseInt(match[1], 10);
      const png = await readFile(path.join(workDir, f));
      pages.push({ pageNumber, png });
    }

    return pages;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
