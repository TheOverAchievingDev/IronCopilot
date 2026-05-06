import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import prisma from '../lib/prisma.js';
import { searchDocumentChunks } from '../lib/vector-search.js';
import { ingestPdfFromUrl } from '../lib/ingest-pdf.js';
import { formatSimilarity, toolResult } from '../lib/formatters.js';

export function registerTechnicalDocTools(server: McpServer) {

  // ── search_technical_docs ──────────────────────────────────
  server.tool(
    'search_technical_docs',
    'Semantic search across equipment manuals, service bulletins, wiring diagrams, and tech tips. Use this to find manufacturer documentation relevant to a diagnosis, repair procedure, or equipment specification question.',
    {
      query: z.string().describe('Natural language search query (e.g., "Pitco SSH55 flame rollout troubleshooting")'),
      manufacturer: z.string().optional().describe('Filter by manufacturer name'),
      doc_type: z.string().optional().describe('Filter by type: manual, bulletin, wiring_diagram, spec_sheet, tech_tip'),
      model_number: z.string().optional().describe('Filter by equipment model'),
      limit: z.number().optional().describe('Number of results (default 5, max 10)'),
    },
    async (params) => {
      try {
        const results = await searchDocumentChunks(params.query, {
          manufacturer: params.manufacturer,
          docType: params.doc_type,
          modelNumber: params.model_number,
          limit: params.limit,
        });

        if (results.length === 0) {
          return toolResult('No matching technical documents found. Try broadening your search terms or removing filters.');
        }

        const lines = [`Found ${results.length} relevant section(s):\n`];
        results.forEach((r, i) => {
          const page = r.page_number ? ` (p. ${r.page_number})` : '';
          const section = r.section ? ` — ${r.section}` : '';
          lines.push(`[${i + 1}] ${r.title}${section}${page}`);
          lines.push(`Type: ${r.doc_type} | Manufacturer: ${r.manufacturer || 'N/A'} | Similarity: ${formatSimilarity(r.similarity)}`);
          lines.push(`Content: ${r.content}`);
          if (r.page_image_url) lines.push(`Page Image: ${r.page_image_url}`);
          lines.push(`Document ID: ${r.document_id}\n`);
        });

        return toolResult(lines.join('\n'));
      } catch (err: any) {
        return toolResult(`Error searching technical docs: ${err.message}`, true);
      }
    }
  );

  // ── get_document ───────────────────────────────────────────
  server.tool(
    'get_document',
    'Retrieve full content of a specific technical document or a specific page/section range. Use this when you need more context than a search snippet provides.',
    {
      document_id: z.string().describe('Document ID from search results'),
      page_start: z.number().optional().describe('Start page (if retrieving a range)'),
      page_end: z.number().optional().describe('End page'),
      section: z.string().optional().describe('Section heading to retrieve'),
    },
    async (params) => {
      try {
        const doc = await prisma.document.findUnique({
          where: { id: params.document_id },
        });

        if (!doc) {
          return toolResult(`Document not found: ${params.document_id}`, true);
        }

        const where: any = { documentId: params.document_id };
        if (params.page_start != null || params.page_end != null) {
          where.pageNumber = {};
          if (params.page_start != null) where.pageNumber.gte = params.page_start;
          if (params.page_end != null) where.pageNumber.lte = params.page_end;
        }
        if (params.section) {
          where.section = { contains: params.section, mode: 'insensitive' };
        }

        const chunks = await prisma.documentChunk.findMany({
          where,
          orderBy: { chunkIndex: 'asc' },
        });

        if (chunks.length === 0) {
          return toolResult(`No content found for the specified page/section range in "${doc.title}".`);
        }

        const header = [
          `${doc.title}`,
          `Type: ${doc.docType} | Manufacturer: ${doc.manufacturer || 'N/A'}`,
          `Models: ${doc.modelNumbers.length > 0 ? doc.modelNumbers.join(', ') : 'N/A'}`,
          doc.sourceUrl ? `Source: ${doc.sourceUrl}` : null,
          `Chunks: ${chunks.length} of ${doc.pageCount ? doc.pageCount + ' pages' : 'unknown length'}`,
          '---',
        ].filter(Boolean).join('\n');

        const content = chunks.map(c => {
          const prefix = c.section ? `[${c.section}]` : c.pageNumber ? `[p.${c.pageNumber}]` : '';
          return prefix ? `${prefix}\n${c.content}` : c.content;
        }).join('\n\n');

        return toolResult(`${header}\n\n${content}`);
      } catch (err: any) {
        return toolResult(`Error retrieving document: ${err.message}`, true);
      }
    }
  );

  // ── ingest_document ────────────────────────────────────────
  server.tool(
    'ingest_document',
    'Download a PDF from a URL and ingest it into the knowledge base. Extracts text, chunks it, generates embeddings, and stores it for semantic search. Use this when the user wants to add a new manual, bulletin, or tech document.',
    {
      url: z.string().describe('Direct URL to a PDF file'),
      title: z.string().describe('Document title (e.g., "Pitco SSH55 Service Manual")'),
      manufacturer: z.string().optional().describe('Manufacturer name'),
      doc_type: z.string().optional().describe('Document type: manual, bulletin, wiring_diagram, spec_sheet, tech_tip (default: manual)'),
      model_numbers: z.array(z.string()).optional().describe('Equipment model numbers this document covers'),
      tags: z.array(z.string()).optional().describe('Tags for categorization'),
    },
    async (params) => {
      try {
        const result = await ingestPdfFromUrl(params.url, {
          title: params.title,
          manufacturer: params.manufacturer,
          docType: params.doc_type,
          modelNumbers: params.model_numbers,
          tags: params.tags,
        });

        return toolResult(
          `Document ingested successfully.\n\n` +
          `Title: ${params.title}\n` +
          `Manufacturer: ${params.manufacturer || 'N/A'}\n` +
          `Models: ${(params.model_numbers || []).join(', ') || 'N/A'}\n` +
          `Pages: ${result.pages}\n` +
          `Chunks: ${result.chunks} (with embeddings)\n` +
          `Document ID: ${result.documentId}\n\n` +
          `This document is now searchable via search_technical_docs.`
        );
      } catch (err: any) {
        return toolResult(`Error ingesting document: ${err.message}`, true);
      }
    }
  );
}
