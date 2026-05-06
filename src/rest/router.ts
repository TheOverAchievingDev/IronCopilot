import { Router } from 'express';
import { createHash } from 'crypto';
import prisma from '../lib/prisma.js';
import {
  searchDocumentChunks,
  searchRepairRecordsByVector,
  searchDiagnosticsByVector,
} from '../lib/vector-search.js';
import { ingestPdfFromUrl, downloadPdf } from '../lib/ingest-pdf.js';
import { renderPdfPagesToPng } from '../lib/pdf-render.js';
import { isR2Configured, uploadToR2 } from '../lib/r2.js';
import { requireApiKey } from './auth.js';

export function createRestRouter(): Router {
  const router = Router();

  router.use(requireApiKey);

  // ── SEARCH ────────────────────────────────────────────────────

  router.post('/search/docs', async (req, res) => {
    try {
      const { query, manufacturer, doc_type, model_number, limit } = req.body ?? {};
      if (!query || typeof query !== 'string') {
        return res.status(400).json({ success: false, error: '"query" (string) is required' });
      }
      const results = await searchDocumentChunks(query, {
        manufacturer,
        docType: doc_type,
        modelNumber: model_number,
        limit,
      });
      res.json({ success: true, data: { results } });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.post('/search/repair-history', async (req, res) => {
    try {
      const {
        query,
        manufacturer,
        model_number,
        equipment_type,
        customer_name,
        date_from,
        date_to,
        limit,
      } = req.body ?? {};
      if (!query || typeof query !== 'string') {
        return res.status(400).json({ success: false, error: '"query" (string) is required' });
      }
      const results = await searchRepairRecordsByVector(query, {
        manufacturer,
        modelNumber: model_number,
        equipmentType: equipment_type,
        customerName: customer_name,
        dateFrom: date_from,
        dateTo: date_to,
        limit,
      });
      res.json({ success: true, data: { results } });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.post('/search/diagnostics', async (req, res) => {
    try {
      const { query, equipment_type, manufacturer, model_number, symptom, limit } = req.body ?? {};
      if (!query || typeof query !== 'string') {
        return res.status(400).json({ success: false, error: '"query" (string) is required' });
      }
      const results = await searchDiagnosticsByVector(query, {
        equipmentType: equipment_type,
        manufacturer,
        modelNumber: model_number,
        symptom,
        limit,
      });
      res.json({ success: true, data: { results } });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.post('/search/parts', async (req, res) => {
    try {
      const {
        query,
        part_number,
        manufacturer,
        category,
        fits_model,
        include_cross_refs,
        limit,
      } = req.body ?? {};

      const max = Math.min(typeof limit === 'number' ? limit : 10, 50);
      const includeCrossRefs = include_cross_refs !== false;

      const conditions: any[] = [];
      if (query) {
        conditions.push({
          OR: [
            { partNumber: { contains: query, mode: 'insensitive' } },
            { description: { contains: query, mode: 'insensitive' } },
          ],
        });
      }
      if (part_number) conditions.push({ partNumber: { contains: part_number, mode: 'insensitive' } });
      if (manufacturer) conditions.push({ manufacturer: { contains: manufacturer, mode: 'insensitive' } });
      if (category) conditions.push({ category });
      if (fits_model) conditions.push({ fitsModels: { has: fits_model } });

      const where: any = conditions.length > 0 ? { AND: conditions } : {};

      const parts = await prisma.part.findMany({
        where,
        include: includeCrossRefs
          ? {
              crossRefs: { include: { alternatePart: true } },
              crossRefTargets: { include: { primaryPart: true } },
            }
          : undefined,
        take: max,
        orderBy: { partNumber: 'asc' },
      });

      res.json({ success: true, data: { results: parts } });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.post('/search/equipment', async (req, res) => {
    try {
      const { customer_name, manufacturer, model_number, equipment_type, serial_number, limit } =
        req.body ?? {};
      const max = Math.min(typeof limit === 'number' ? limit : 10, 50);
      const where: any = {};
      if (customer_name) where.customerName = { contains: customer_name, mode: 'insensitive' };
      if (manufacturer) where.manufacturer = { contains: manufacturer, mode: 'insensitive' };
      if (model_number) where.modelNumber = { contains: model_number, mode: 'insensitive' };
      if (equipment_type) where.equipmentType = equipment_type;
      if (serial_number) where.serialNumber = { contains: serial_number, mode: 'insensitive' };

      const results = await prisma.equipment.findMany({
        where,
        take: max,
        orderBy: [{ customerName: 'asc' }, { manufacturer: 'asc' }],
      });
      res.json({ success: true, data: { results } });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ── LOOKUP ────────────────────────────────────────────────────

  router.post('/lookup/refrigerant', async (req, res) => {
    try {
      const { refrigerant, temperature_f } = req.body ?? {};
      if (!refrigerant || typeof refrigerant !== 'string') {
        return res.status(400).json({ success: false, error: '"refrigerant" (string) is required' });
      }
      let data = await prisma.refrigerantData.findUnique({ where: { refrigerant } });
      if (!data) {
        data = await prisma.refrigerantData.findFirst({
          where: { refrigerant: { equals: refrigerant, mode: 'insensitive' } },
        });
      }
      if (!data) {
        return res.json({ success: true, data: null });
      }

      let ptAtTemp: { tempF: number; psig: number; interpolated: boolean } | null = null;
      if (typeof temperature_f === 'number' && Array.isArray(data.ptData)) {
        const pts = data.ptData as Array<{ tempF: number; psig: number }>;
        const exact = pts.find((p) => p.tempF === temperature_f);
        if (exact) {
          ptAtTemp = { tempF: exact.tempF, psig: exact.psig, interpolated: false };
        } else {
          const sorted = [...pts].sort((a, b) => a.tempF - b.tempF);
          const lower = sorted.filter((p) => p.tempF <= temperature_f).pop();
          const upper = sorted.find((p) => p.tempF >= temperature_f);
          if (lower && upper && lower !== upper) {
            const ratio = (temperature_f - lower.tempF) / (upper.tempF - lower.tempF);
            ptAtTemp = {
              tempF: temperature_f,
              psig: +(lower.psig + ratio * (upper.psig - lower.psig)).toFixed(2),
              interpolated: true,
            };
          }
        }
      }

      res.json({ success: true, data: { ...data, ptAtTemp } });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.post('/lookup/equipment-specs', async (req, res) => {
    try {
      const { manufacturer, model_number } = req.body ?? {};
      if (!manufacturer || !model_number) {
        return res
          .status(400)
          .json({ success: false, error: '"manufacturer" and "model_number" are required' });
      }
      let spec = await prisma.equipmentSpec.findUnique({
        where: { manufacturer_modelNumber: { manufacturer, modelNumber: model_number } },
      });
      if (!spec) {
        spec = await prisma.equipmentSpec.findFirst({
          where: {
            manufacturer: { equals: manufacturer, mode: 'insensitive' },
            modelNumber: { equals: model_number, mode: 'insensitive' },
          },
        });
      }
      res.json({ success: true, data: spec });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ── DOCUMENTS ─────────────────────────────────────────────────

  router.get('/documents/:id', async (req, res) => {
    try {
      const doc = await prisma.document.findUnique({
        where: { id: req.params.id },
        include: {
          chunks: {
            orderBy: { chunkIndex: 'asc' },
            select: {
              id: true,
              chunkIndex: true,
              pageNumber: true,
              section: true,
              content: true,
              tokenCount: true,
            },
          },
          pages: {
            orderBy: { pageNumber: 'asc' },
            select: {
              pageNumber: true,
              imageUrl: true,
              width: true,
              height: true,
              byteSize: true,
            },
          },
        },
      });
      if (!doc) {
        return res.status(404).json({ success: false, error: 'Document not found' });
      }
      res.json({ success: true, data: doc });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.post('/documents/ingest', async (req, res) => {
    try {
      const { url, title, manufacturer, doc_type, model_numbers, tags } = req.body ?? {};
      if (!url || typeof url !== 'string') {
        return res.status(400).json({ success: false, error: '"url" (string) is required' });
      }
      if (!title || typeof title !== 'string') {
        return res.status(400).json({ success: false, error: '"title" (string) is required' });
      }
      const result = await ingestPdfFromUrl(url, {
        title,
        manufacturer,
        docType: doc_type,
        modelNumbers: Array.isArray(model_numbers) ? model_numbers : undefined,
        tags: Array.isArray(tags) ? tags : undefined,
      });
      res.json({ success: true, data: result });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ── ADMIN ─────────────────────────────────────────────────────

  /**
   * List documents that are eligible for page-image backfill (have a sourceUrl,
   * no pages persisted yet). The orchestrator iterates this list and POSTs to
   * /admin/backfill-document for each.
   */
  router.get('/admin/backfill-pages/candidates', async (_req, res) => {
    try {
      const docs = await prisma.document.findMany({
        where: { sourceUrl: { not: null }, pages: { none: {} } },
        select: { id: true, title: true, sourceUrl: true, contentHash: true, pageCount: true },
        orderBy: { createdAt: 'asc' },
      });
      res.json({ success: true, data: { candidates: docs } });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  /**
   * Backfill page images for a single document. Server-side because pdftoppm
   * is only available inside the Railway container.
   */
  router.post('/admin/backfill-document', async (req, res) => {
    try {
      const { document_id, dpi } = req.body ?? {};
      if (!document_id || typeof document_id !== 'string') {
        return res.status(400).json({ success: false, error: '"document_id" (string) required' });
      }
      if (!isR2Configured()) {
        return res.status(503).json({ success: false, error: 'R2 not configured' });
      }

      const doc = await prisma.document.findUnique({ where: { id: document_id } });
      if (!doc) return res.status(404).json({ success: false, error: 'Document not found' });
      if (!doc.sourceUrl) {
        return res.status(400).json({ success: false, error: 'Document has no sourceUrl' });
      }

      const existingPages = await prisma.documentPage.count({ where: { documentId: doc.id } });
      if (existingPages > 0) {
        return res.json({
          success: true,
          data: { documentId: doc.id, skipped: 'already_has_pages', existingPages },
        });
      }

      const pdfBuffer = await downloadPdf(doc.sourceUrl);
      const contentHash = createHash('sha256').update(pdfBuffer).digest('hex');

      // If another doc already has this hash, skip to avoid violating the unique constraint.
      const collision = await prisma.document.findUnique({ where: { contentHash } });
      if (collision && collision.id !== doc.id) {
        return res.json({
          success: true,
          data: {
            documentId: doc.id,
            skipped: 'hash_collision',
            collidesWith: collision.id,
          },
        });
      }

      const rendered = await renderPdfPagesToPng(pdfBuffer, { dpi: typeof dpi === 'number' ? dpi : 150 });

      const concurrency = 4;
      let uploaded = 0;
      for (let i = 0; i < rendered.length; i += concurrency) {
        const batch = rendered.slice(i, i + concurrency);
        const results = await Promise.all(
          batch.map(async (p) => {
            const key = `documents/${doc.id}/page-${String(p.pageNumber).padStart(4, '0')}.png`;
            const url = await uploadToR2(key, p.png, 'image/png');
            return { p, url };
          }),
        );
        await prisma.documentPage.createMany({
          data: results.map(({ p, url }) => ({
            documentId: doc.id,
            pageNumber: p.pageNumber,
            imageUrl: url,
            byteSize: p.png.length,
          })),
          skipDuplicates: true,
        });
        uploaded += results.length;
      }

      await prisma.document.update({
        where: { id: doc.id },
        data: { contentHash },
      });

      res.json({
        success: true,
        data: {
          documentId: doc.id,
          title: doc.title,
          pages: uploaded,
          contentHash: contentHash.slice(0, 16) + '…',
        },
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ── STATS ─────────────────────────────────────────────────────

  router.get('/stats', async (_req, res) => {
    try {
      const [docs, chunks, repairs, parts, equipment, refrigerants, specs, diagnostics] =
        await Promise.all([
          prisma.document.count(),
          prisma.documentChunk.count(),
          prisma.repairRecord.count(),
          prisma.part.count(),
          prisma.equipment.count(),
          prisma.refrigerantData.count(),
          prisma.equipmentSpec.count(),
          prisma.diagnosticProcedure.count(),
        ]);
      res.json({
        success: true,
        data: { docs, chunks, repairs, parts, equipment, refrigerants, specs, diagnostics },
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  return router;
}
