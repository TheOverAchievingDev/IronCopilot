import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import prisma from '../lib/prisma.js';
import { formatCurrency, toolResult } from '../lib/formatters.js';

export function registerPartsTools(server: McpServer) {

  // ── search_parts ───────────────────────────────────────────
  server.tool(
    'search_parts',
    'Search the parts catalog by part number, description, manufacturer, category, or equipment model compatibility. Use this to look up part details, pricing, cross-references, and sourcing info.',
    {
      query: z.string().optional().describe('Free-text search across part number + description'),
      part_number: z.string().optional().describe('Exact or partial part number match'),
      manufacturer: z.string().optional().describe('OEM manufacturer'),
      category: z.string().optional().describe('compressor, gas_valve, thermostat, bearing, gasket, ignitor, contactor, relay, motor, fan_blade, door_gasket, etc.'),
      fits_model: z.string().optional().describe('Equipment model the part fits'),
      include_cross_refs: z.boolean().optional().describe('Include cross-reference alternates (default true)'),
      limit: z.number().optional().describe('Number of results (default 10)'),
    },
    async (params) => {
      try {
        const limit = Math.min(params.limit ?? 10, 50);
        const includeCrossRefs = params.include_cross_refs !== false;

        const where: any = {};
        const conditions: any[] = [];

        if (params.query) {
          conditions.push({
            OR: [
              { partNumber: { contains: params.query, mode: 'insensitive' } },
              { description: { contains: params.query, mode: 'insensitive' } },
            ],
          });
        }
        if (params.part_number) {
          conditions.push({ partNumber: { contains: params.part_number, mode: 'insensitive' } });
        }
        if (params.manufacturer) {
          conditions.push({ manufacturer: { contains: params.manufacturer, mode: 'insensitive' } });
        }
        if (params.category) {
          conditions.push({ category: params.category });
        }
        if (params.fits_model) {
          conditions.push({ fitsModels: { has: params.fits_model } });
        }

        if (conditions.length > 0) {
          where.AND = conditions;
        }

        const parts: any[] = await prisma.part.findMany({
          where,
          include: includeCrossRefs ? {
            crossRefs: { include: { alternatePart: true } },
            crossRefTargets: { include: { primaryPart: true } },
          } : undefined,
          take: limit,
          orderBy: { partNumber: 'asc' },
        });

        if (parts.length === 0) {
          return toolResult('No matching parts found.');
        }

        const output = [`Found ${parts.length} part(s):\n`];

        parts.forEach((p: any, i: number) => {
          output.push(`[${i + 1}] ${p.manufacturer} ${p.description} — Part #${p.partNumber}`);
          output.push(`Category: ${p.category}`);
          if (p.fitsModels.length > 0) output.push(`Fits: ${p.fitsModels.join(', ')}`);
          if (p.fitsEquipTypes.length > 0) output.push(`Equipment Types: ${p.fitsEquipTypes.join(', ')}`);
          if (p.preferredSupplier) output.push(`Preferred Supplier: ${p.preferredSupplier}`);
          if (p.estimatedCost != null) output.push(`Estimated Cost: ${formatCurrency(p.estimatedCost)}`);
          if (p.leadTimeDays != null) output.push(`Lead Time: ${p.leadTimeDays} day(s)`);
          if (p.specs) output.push(`Specs: ${JSON.stringify(p.specs)}`);
          if (p.discontinued) output.push(`!! DISCONTINUED`);
          if (p.notes) output.push(`Notes: ${p.notes}`);
          output.push(`ID: ${p.id}`);

          // Cross-references
          if (includeCrossRefs) {
            const refs = [
              ...(p.crossRefs || []).map((cr: any) => ({
                type: cr.relationship,
                partNumber: cr.alternatePart.partNumber,
                description: cr.alternatePart.description,
                cost: cr.alternatePart.estimatedCost,
                verified: cr.verified,
                notes: cr.notes,
              })),
              ...(p.crossRefTargets || []).map((cr: any) => ({
                type: `referenced by (${cr.relationship})`,
                partNumber: cr.primaryPart.partNumber,
                description: cr.primaryPart.description,
                cost: cr.primaryPart.estimatedCost,
                verified: cr.verified,
                notes: cr.notes,
              })),
            ];
            if (refs.length > 0) {
              output.push('Cross-References:');
              refs.forEach(ref => {
                const v = ref.verified ? ' [VERIFIED]' : '';
                const c = ref.cost != null ? ` (${formatCurrency(ref.cost)})` : '';
                output.push(`  - ${ref.type}: ${ref.partNumber} — ${ref.description}${c}${v}`);
                if (ref.notes) output.push(`    Note: ${ref.notes}`);
              });
            }
          }
          output.push('');
        });

        return toolResult(output.join('\n'));
      } catch (err: any) {
        return toolResult(`Error searching parts: ${err.message}`, true);
      }
    }
  );

  // ── add_part ───────────────────────────────────────────────
  server.tool(
    'add_part',
    'Add a new part to the catalog.',
    {
      part_number: z.string().describe('Part number (must be unique)'),
      manufacturer: z.string().describe('OEM manufacturer'),
      description: z.string().describe('Part description'),
      category: z.string().describe('Part category'),
      fits_models: z.array(z.string()).optional().describe('Equipment models this part fits'),
      fits_equip_types: z.array(z.string()).optional().describe('Equipment types this part fits'),
      preferred_supplier: z.string().optional().describe('Supplier name'),
      estimated_cost: z.number().optional().describe('Cost in dollars'),
      lead_time_days: z.number().optional().describe('Typical lead time'),
      specs: z.record(z.any()).optional().describe('Key-value specifications'),
      notes: z.string().optional().describe('Notes'),
    },
    async (params) => {
      try {
        const part = await prisma.part.create({
          data: {
            partNumber: params.part_number,
            manufacturer: params.manufacturer,
            description: params.description,
            category: params.category,
            fitsModels: params.fits_models || [],
            fitsEquipTypes: params.fits_equip_types || [],
            preferredSupplier: params.preferred_supplier,
            estimatedCost: params.estimated_cost,
            leadTimeDays: params.lead_time_days,
            specs: params.specs || undefined,
            notes: params.notes,
          },
        });

        return toolResult(
          `Part added successfully.\n\n` +
          `Part #${part.partNumber} — ${part.manufacturer} ${part.description}\n` +
          `Category: ${part.category}\n` +
          `ID: ${part.id}`
        );
      } catch (err: any) {
        if (err.code === 'P2002') {
          return toolResult(`Part number "${params.part_number}" already exists in the catalog.`, true);
        }
        return toolResult(`Error adding part: ${err.message}`, true);
      }
    }
  );

  // ── add_cross_reference ────────────────────────────────────
  server.tool(
    'add_cross_reference',
    'Add a cross-reference between two parts (e.g., OEM to aftermarket equivalent).',
    {
      primary_part_number: z.string().describe('The OEM/primary part number'),
      alternate_part_number: z.string().describe('The alternate part number'),
      relationship: z.string().describe('oem_equivalent, aftermarket, superseded_by, compatible'),
      notes: z.string().optional().describe('Notes about compatibility differences'),
      verified: z.boolean().optional().describe('Whether this cross-ref has been field-verified'),
    },
    async (params) => {
      try {
        const primary = await prisma.part.findUnique({ where: { partNumber: params.primary_part_number } });
        if (!primary) {
          return toolResult(`Primary part not found: ${params.primary_part_number}`, true);
        }

        const alternate = await prisma.part.findUnique({ where: { partNumber: params.alternate_part_number } });
        if (!alternate) {
          return toolResult(`Alternate part not found: ${params.alternate_part_number}`, true);
        }

        await prisma.partCrossRef.create({
          data: {
            primaryPartId: primary.id,
            alternatePartId: alternate.id,
            relationship: params.relationship,
            notes: params.notes,
            verified: params.verified ?? false,
          },
        });

        return toolResult(
          `Cross-reference added.\n\n` +
          `${params.primary_part_number} → ${params.alternate_part_number}\n` +
          `Relationship: ${params.relationship}\n` +
          `Verified: ${params.verified ? 'Yes' : 'No'}`
        );
      } catch (err: any) {
        if (err.code === 'P2002') {
          return toolResult('This cross-reference already exists.', true);
        }
        return toolResult(`Error adding cross-reference: ${err.message}`, true);
      }
    }
  );
}
