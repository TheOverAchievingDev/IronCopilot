import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import prisma from '../lib/prisma.js';
import { generateEmbedding } from '../lib/embeddings.js';
import { searchRepairRecordsByVector } from '../lib/vector-search.js';
import { formatDate, formatCurrency, formatSimilarity, toolResult } from '../lib/formatters.js';

function formatRepairRecord(r: any, index?: number): string {
  const prefix = index != null ? `[${index}] ` : '';
  const lines = [
    `${prefix}${formatDate(r.job_date || r.jobDate)} — ${r.manufacturer} ${r.model_number || r.modelNumber} @ ${r.customer_name || r.customerName}`,
  ];
  if (r.work_order_number || r.workOrderNumber) lines.push(`WO: ${r.work_order_number || r.workOrderNumber}`);
  if (r.serial_number || r.serialNumber) lines.push(`Serial: ${r.serial_number || r.serialNumber}`);
  lines.push(`Symptom: ${r.reported_symptom || r.reportedSymptom}`);
  if (r.diagnostic_steps || r.diagnosticSteps) lines.push(`Diagnostic Steps: ${r.diagnostic_steps || r.diagnosticSteps}`);
  lines.push(`Root Cause: ${r.root_cause || r.rootCause}`);
  if (r.failed_component || r.failedComponent) lines.push(`Failed Component: ${r.failed_component || r.failedComponent}`);
  lines.push(`Repair: ${r.repair_action || r.repairAction}`);

  // Parts
  const parts = r.partsUsed || r.parts_used;
  if (parts && parts.length > 0) {
    const partStr = parts.map((p: any) =>
      `${p.partNumber || p.part_number} — ${p.description} (x${p.quantity}${p.unitCost || p.unit_cost ? ', ' + formatCurrency(p.unitCost || p.unit_cost) : ''})`
    ).join('; ');
    lines.push(`Parts: ${partStr}`);
  } else {
    lines.push('Parts: None');
  }

  if (r.labor_hours || r.laborHours) lines.push(`Labor: ${r.labor_hours || r.laborHours} hrs`);
  lines.push(`Outcome: ${r.outcome}`);
  if (r.tech_notes || r.techNotes) lines.push(`Notes: ${r.tech_notes || r.techNotes}`);
  if (r.tags && r.tags.length > 0) lines.push(`Tags: ${r.tags.join(', ')}`);
  if (r.similarity != null) lines.push(`Similarity: ${formatSimilarity(r.similarity)}`);
  lines.push(`ID: ${r.id}`);

  return lines.join('\n');
}

export function registerRepairHistoryTools(server: McpServer) {

  // ── search_repair_history ──────────────────────────────────
  server.tool(
    'search_repair_history',
    'Search past repair records by equipment, symptom, customer, or free-text query. Use this to find how similar problems were diagnosed and resolved in the past.',
    {
      query: z.string().optional().describe('Semantic search across repair narratives'),
      manufacturer: z.string().optional().describe('Filter by manufacturer'),
      model_number: z.string().optional().describe('Filter by model'),
      equipment_type: z.string().optional().describe('Filter by type (fryer, oven, reach_in, etc.)'),
      customer_name: z.string().optional().describe('Filter by customer'),
      symptom: z.string().optional().describe('Keyword match on reported symptom'),
      date_from: z.string().optional().describe('ISO date — filter jobs after this date'),
      date_to: z.string().optional().describe('ISO date — filter jobs before this date'),
      limit: z.number().optional().describe('Number of results (default 5, max 20)'),
    },
    async (params) => {
      try {
        const limit = Math.min(params.limit ?? 5, 20);

        // Semantic search path
        if (params.query) {
          const results = await searchRepairRecordsByVector(params.query, {
            manufacturer: params.manufacturer,
            modelNumber: params.model_number,
            equipmentType: params.equipment_type,
            customerName: params.customer_name,
            dateFrom: params.date_from,
            dateTo: params.date_to,
            limit,
          });

          if (results.length === 0) {
            return toolResult('No matching repair records found.');
          }

          // Fetch parts for each record
          const ids = results.map(r => r.id);
          const parts = await prisma.repairPart.findMany({
            where: { repairRecordId: { in: ids } },
          });
          const partsByRecord = new Map<string, typeof parts>();
          parts.forEach(p => {
            const arr = partsByRecord.get(p.repairRecordId) || [];
            arr.push(p);
            partsByRecord.set(p.repairRecordId, arr);
          });

          const output = [`Found ${results.length} matching repair(s):\n`];
          results.forEach((r, i) => {
            (r as any).parts_used = partsByRecord.get(r.id) || [];
            output.push(formatRepairRecord(r, i + 1));
            output.push('');
          });

          return toolResult(output.join('\n'));
        }

        // Standard filter path
        const where: any = {};
        if (params.manufacturer) where.manufacturer = { contains: params.manufacturer, mode: 'insensitive' };
        if (params.model_number) where.modelNumber = { contains: params.model_number, mode: 'insensitive' };
        if (params.equipment_type) where.equipmentType = params.equipment_type;
        if (params.customer_name) where.customerName = { contains: params.customer_name, mode: 'insensitive' };
        if (params.symptom) where.reportedSymptom = { contains: params.symptom, mode: 'insensitive' };
        if (params.date_from || params.date_to) {
          where.jobDate = {};
          if (params.date_from) where.jobDate.gte = new Date(params.date_from);
          if (params.date_to) where.jobDate.lte = new Date(params.date_to);
        }

        const records = await prisma.repairRecord.findMany({
          where,
          include: { partsUsed: true },
          orderBy: { jobDate: 'desc' },
          take: limit,
        });

        if (records.length === 0) {
          return toolResult('No matching repair records found.');
        }

        const output = [`Found ${records.length} matching repair(s):\n`];
        records.forEach((r, i) => {
          output.push(formatRepairRecord(r, i + 1));
          output.push('');
        });

        return toolResult(output.join('\n'));
      } catch (err: any) {
        return toolResult(`Error searching repair history: ${err.message}`, true);
      }
    }
  );

  // ── log_repair ─────────────────────────────────────────────
  server.tool(
    'log_repair',
    'Log a completed repair record. Use this after a job is done to record the diagnosis, repair action, parts used, and outcome for future reference.',
    {
      manufacturer: z.string().describe('Equipment manufacturer'),
      model_number: z.string().describe('Equipment model number'),
      serial_number: z.string().optional().describe('Serial number'),
      equipment_type: z.string().describe('fryer, oven, reach_in, walk_in, ice_machine, dishwasher, mixer, prep_table, exhaust_hood, etc.'),
      customer_name: z.string().describe('Customer/site name'),
      site_address: z.string().optional().describe('Site address'),
      reported_symptom: z.string().describe('What was reported'),
      diagnostic_steps: z.string().optional().describe('What was checked and in what order'),
      root_cause: z.string().describe('Determined root cause'),
      failed_component: z.string().optional().describe('Specific failed part'),
      repair_action: z.string().describe('What was done'),
      parts_used: z.array(z.object({
        partNumber: z.string(),
        description: z.string(),
        quantity: z.number().optional(),
        unitCost: z.number().optional(),
        supplier: z.string().optional(),
      })).optional().describe('Array of parts used'),
      labor_hours: z.number().optional().describe('Hours on site'),
      outcome: z.string().describe('resolved, parts_on_order, needs_return, condemned, referred'),
      tech_notes: z.string().optional().describe('Free-form notes'),
      tags: z.array(z.string()).optional().describe('Tags for categorization'),
      job_date: z.string().describe('ISO date of the job'),
      work_order_number: z.string().optional().describe('Zoho FSM WO number'),
      equipment_id: z.string().optional().describe('Equipment registry ID if known'),
    },
    async (params) => {
      try {
        // Generate embedding from the repair narrative
        const narrativeText = [
          params.reported_symptom,
          params.root_cause,
          params.repair_action,
          params.tech_notes || '',
        ].join(' | ');

        const embedding = await generateEmbedding(narrativeText);
        const vectorStr = `[${embedding.join(',')}]`;

        // Create the repair record (without embedding — Prisma can't handle Unsupported fields directly)
        const record = await prisma.repairRecord.create({
          data: {
            manufacturer: params.manufacturer,
            modelNumber: params.model_number,
            serialNumber: params.serial_number,
            equipmentType: params.equipment_type,
            customerName: params.customer_name,
            siteAddress: params.site_address,
            reportedSymptom: params.reported_symptom,
            diagnosticSteps: params.diagnostic_steps,
            rootCause: params.root_cause,
            failedComponent: params.failed_component,
            repairAction: params.repair_action,
            laborHours: params.labor_hours,
            outcome: params.outcome,
            techNotes: params.tech_notes,
            tags: params.tags || [],
            jobDate: new Date(params.job_date),
            workOrderNumber: params.work_order_number,
            equipmentId: params.equipment_id,
            partsUsed: params.parts_used ? {
              create: params.parts_used.map(p => ({
                partNumber: p.partNumber,
                description: p.description,
                quantity: p.quantity ?? 1,
                unitCost: p.unitCost,
                supplier: p.supplier,
              })),
            } : undefined,
          },
          include: { partsUsed: true },
        });

        // Store the embedding via raw SQL
        await prisma.$executeRawUnsafe(
          `UPDATE repair_records SET embedding = $1::vector WHERE id = $2`,
          vectorStr,
          record.id
        );

        // Update equipment last service date if equipment_id provided
        if (params.equipment_id) {
          await prisma.equipment.update({
            where: { id: params.equipment_id },
            data: { lastServiceDate: new Date(params.job_date) },
          }).catch(() => {}); // Silently fail if equipment doesn't exist
        }

        return toolResult(
          `Repair record logged successfully.\n\n` +
          `ID: ${record.id}\n` +
          `${params.manufacturer} ${params.model_number} @ ${params.customer_name}\n` +
          `Outcome: ${params.outcome}\n` +
          `Parts: ${record.partsUsed.length} item(s)\n` +
          `Embedding: generated and stored for semantic search`
        );
      } catch (err: any) {
        return toolResult(`Error logging repair: ${err.message}`, true);
      }
    }
  );

  // ── get_repair_record ──────────────────────────────────────
  server.tool(
    'get_repair_record',
    'Get full details of a specific repair record by ID.',
    {
      repair_id: z.string().describe('Repair record ID'),
    },
    async (params) => {
      try {
        const record = await prisma.repairRecord.findUnique({
          where: { id: params.repair_id },
          include: { partsUsed: true, equipment: true },
        });

        if (!record) {
          return toolResult(`Repair record not found: ${params.repair_id}`, true);
        }

        return toolResult(formatRepairRecord(record));
      } catch (err: any) {
        return toolResult(`Error fetching repair record: ${err.message}`, true);
      }
    }
  );
}
