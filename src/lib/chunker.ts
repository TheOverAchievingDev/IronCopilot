/**
 * Text chunking utilities for document ingestion.
 * Extracted to a standalone module so it can be imported without pulling in pdf-parse.
 */

export interface TextChunk {
  content: string;
  chunkIndex: number;
  pageNumber: number | null;
  section: string | null;
  tokenCount: number;
}

/** Rough token count — ~4 chars per token for English technical text */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Split extracted PDF text into chunks targeting ~500 tokens with ~50 token overlap.
 * Strategy:
 *  1. Split into pages (use per-page text if available, else heuristic split)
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

  const rawPages = pageTexts && pageTexts.length > 0 ? pageTexts : splitIntoPages(fullText, pageCount);
  const pages = stripBoilerplate(rawPages);

  let previousTail = '';

  for (let pageIdx = 0; pageIdx < pages.length; pageIdx++) {
    const pageNum = pageIdx + 1;
    const pageText = pages[pageIdx].trim();
    if (!pageText) continue;

    const paragraphs = pageText.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);

    let currentContent = previousTail;
    let currentSection: string | null = null;

    for (const para of paragraphs) {
      const headingMatch = para.match(/^([A-Z][A-Z0-9 \-\/&]{4,})$/m)
        || para.match(/^(\d+\.[\d.]* .+)$/m);

      if (headingMatch) {
        currentSection = headingMatch[1].trim();
      }

      const combined = currentContent ? `${currentContent}\n\n${para}` : para;
      const tokens = estimateTokens(combined);

      if (tokens > targetTokens && currentContent) {
        chunks.push({
          content: currentContent.trim(),
          chunkIndex: chunkIndex++,
          pageNumber: pageNum,
          section: currentSection,
          tokenCount: estimateTokens(currentContent),
        });

        previousTail = extractOverlap(currentContent, overlapTokens);
        currentContent = previousTail ? `${previousTail}\n\n${para}` : para;
      } else if (tokens > targetTokens * 1.5 && !currentContent) {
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

    if (currentContent.trim() && currentContent.trim() !== previousTail.trim()) {
      const tokens = estimateTokens(currentContent);
      if (tokens > targetTokens) {
        chunks.push({
          content: currentContent.trim(),
          chunkIndex: chunkIndex++,
          pageNumber: pageNum,
          section: currentSection,
          tokenCount: tokens,
        });
        previousTail = extractOverlap(currentContent, overlapTokens);
      } else {
        previousTail = currentContent;
        continue;
      }
    }

    if (currentContent.trim() === previousTail.trim()) {
      // carry forward
    } else {
      previousTail = extractOverlap(currentContent, overlapTokens);
    }
  }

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

/**
 * Strip lines that appear on most pages (running headers, footers, page numbers).
 * Conservative: only removes short lines that show up on >40% of pages.
 */
export function stripBoilerplate(pages: string[]): string[] {
  if (pages.length < 4) return pages; // not enough pages to detect repetition

  const lineCounts = new Map<string, number>();
  const normalize = (s: string) =>
    s.trim().replace(/\s+/g, ' ').replace(/\d+/g, '#'); // collapse digits so "Page 5" matches "Page 6"

  for (const page of pages) {
    const seen = new Set<string>();
    for (const line of page.split('\n')) {
      const norm = normalize(line);
      if (norm.length === 0 || norm.length > 120) continue;
      if (seen.has(norm)) continue;
      seen.add(norm);
      lineCounts.set(norm, (lineCounts.get(norm) ?? 0) + 1);
    }
  }

  const threshold = Math.max(2, Math.floor(pages.length * 0.4));
  const boilerplate = new Set<string>();
  for (const [line, count] of lineCounts) {
    if (count >= threshold) boilerplate.add(line);
  }

  if (boilerplate.size === 0) return pages;

  return pages.map((page) =>
    page
      .split('\n')
      .filter((line) => !boilerplate.has(normalize(line)))
      .join('\n')
  );
}

function splitIntoPages(text: string, pageCount: number): string[] {
  if (text.includes('\f')) {
    return text.split('\f');
  }
  if (pageCount <= 1) return [text];

  const avgLen = Math.ceil(text.length / pageCount);
  const pages: string[] = [];
  for (let i = 0; i < pageCount; i++) {
    const start = i * avgLen;
    const end = Math.min((i + 1) * avgLen, text.length);
    let breakPoint = text.lastIndexOf('\n\n', end);
    if (breakPoint <= start) breakPoint = end;
    pages.push(text.slice(start, breakPoint));
  }
  return pages;
}

function extractOverlap(text: string, overlapTokens: number): string {
  const charTarget = overlapTokens * 4;
  if (text.length <= charTarget) return text;
  const tail = text.slice(-charTarget);
  const sentenceBreak = tail.indexOf('. ');
  if (sentenceBreak > 0 && sentenceBreak < charTarget / 2) {
    return tail.slice(sentenceBreak + 2);
  }
  return tail;
}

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
