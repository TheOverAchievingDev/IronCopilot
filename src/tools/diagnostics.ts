import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import prisma from '../lib/prisma.js';
import { generateEmbedding } from '../lib/embeddings.js';
import { searchDiagnosticsByVector } from '../lib/vector-search.js';
import { formatDiagnosticSteps, formatSimilarity, toolResult } from '../lib/formatters.js';

function formatProcedure(p: any, index?: number): string {
  const prefix = index != null ? `[${index}] ` : '';
  const lines = [
    `${prefix}Diagnostic Procedure: ${p.title}`,
  ];
  const models = p.model_numbers || p.modelNumbers || [];
  if (models.length > 0 || p.equipment_type || p.equipmentType) {
    lines.push(`Applies to: ${models.join(', ') || 'N/A'} | ${p.equipment_type || p.equipmentType}`);
  }
  if (p.manufacturer) lines.push(`Manufacturer: ${p.manufacturer}`);
  if (p.estimated_time || p.estimatedTime) lines.push(`Estimated time: ${p.estimated_time || p.estimatedTime}`);

  const tools = p.required_tools || p.requiredTools || [];
  if (tools.length > 0) lines.push(`Required tools: ${tools.join(', ')}`);

  const warnings = p.safety_warnings || p.safetyWarnings || [];
  if (warnings.length > 0) {
    warnings.forEach((w: string) => lines.push(`!! Safety: ${w}`));
  }

  if (p.similarity != null) lines.push(`Similarity: ${formatSimilarity(p.similarity)}`);
  lines.push('');

  const steps = Array.isArray(p.steps) ? p.steps : [];
  if (steps.length > 0) {
    lines.push(formatDiagnosticSteps(steps));
  }

  if (p.notes) lines.push(`\nNotes: ${p.notes}`);
  lines.push(`\nID: ${p.id}`);

  return lines.join('\n');
}

export function registerDiagnosticTools(server: McpServer) {

  // ── search_diagnostics ─────────────────────────────────────
  server.tool(
    'search_diagnostics',
    'Search diagnostic troubleshooting procedures by equipment type, model, symptom, or free-text query. Returns structured step-by-step troubleshooting trees.',
    {
      query: z.string().optional().describe('Semantic search query'),
      equipment_type: z.string().optional().describe('Equipment type'),
      manufacturer: z.string().optional().describe('Manufacturer'),
      model_number: z.string().optional().describe('Model'),
      symptom: z.string().optional().describe('Symptom keyword'),
      limit: z.number().optional().describe('Number of results (default 3)'),
    },
    async (params) => {
      try {
        const limit = Math.min(params.limit ?? 3, 10);

        // Semantic search path
        if (params.query) {
          const results = await searchDiagnosticsByVector(params.query, {
            equipmentType: params.equipment_type,
            manufacturer: params.manufacturer,
            modelNumber: params.model_number,
            symptom: params.symptom,
            limit,
          });

          if (results.length === 0) {
            return toolResult('No matching diagnostic procedures found.');
          }

          const output = [`Found ${results.length} diagnostic procedure(s):\n`];
          results.forEach((r, i) => {
            output.push(formatProcedure(r, i + 1));
            output.push('');
          });

          return toolResult(output.join('\n'));
        }

        // Standard filter path
        const where: any = {};
        if (params.equipment_type) where.equipmentType = params.equipment_type;
        if (params.manufacturer) where.manufacturer = { contains: params.manufacturer, mode: 'insensitive' };
        if (params.model_number) where.modelNumbers = { has: params.model_number };
        if (params.symptom) where.symptom = { contains: params.symptom, mode: 'insensitive' };

        const procedures = await prisma.diagnosticProcedure.findMany({
          where,
          take: limit,
          orderBy: { title: 'asc' },
        });

        if (procedures.length === 0) {
          return toolResult('No matching diagnostic procedures found.');
        }

        const output = [`Found ${procedures.length} diagnostic procedure(s):\n`];
        procedures.forEach((p, i) => {
          output.push(formatProcedure(p, i + 1));
          output.push('');
        });

        return toolResult(output.join('\n'));
      } catch (err: any) {
        return toolResult(`Error searching diagnostics: ${err.message}`, true);
      }
    }
  );

  // ── create_diagnostic ──────────────────────────────────────
  server.tool(
    'create_diagnostic',
    'Create a new diagnostic troubleshooting procedure.',
    {
      title: z.string().describe('Procedure title'),
      manufacturer: z.string().optional().describe('Manufacturer'),
      model_numbers: z.array(z.string()).optional().describe('Applicable models'),
      equipment_type: z.string().describe('Equipment type'),
      symptom: z.string().describe('Primary symptom'),
      steps: z.array(z.object({
        stepNumber: z.number(),
        instruction: z.string(),
        expectedResult: z.string().optional(),
        ifPass: z.string().optional(),
        ifFail: z.string().optional(),
        notes: z.string().optional(),
        safetyWarning: z.string().optional(),
      })).describe('Array of diagnostic steps'),
      required_tools: z.array(z.string()).optional().describe('Required tools'),
      safety_warnings: z.array(z.string()).optional().describe('Safety warnings'),
      estimated_time: z.string().optional().describe('Estimated time'),
      tags: z.array(z.string()).optional().describe('Tags'),
      notes: z.string().optional().describe('Notes'),
    },
    async (params) => {
      try {
        // Generate embedding from title + symptom + step instructions
        const embeddingText = [
          params.title,
          params.symptom,
          ...params.steps.map(s => s.instruction),
        ].join(' | ');

        const embedding = await generateEmbedding(embeddingText);
        const vectorStr = `[${embedding.join(',')}]`;

        const procedure = await prisma.diagnosticProcedure.create({
          data: {
            title: params.title,
            manufacturer: params.manufacturer,
            modelNumbers: params.model_numbers || [],
            equipmentType: params.equipment_type,
            symptom: params.symptom,
            steps: params.steps,
            requiredTools: params.required_tools || [],
            safetyWarnings: params.safety_warnings || [],
            estimatedTime: params.estimated_time,
            tags: params.tags || [],
            notes: params.notes,
          },
        });

        // Store embedding via raw SQL
        await prisma.$executeRawUnsafe(
          `UPDATE diagnostic_procedures SET embedding = $1::vector WHERE id = $2`,
          vectorStr,
          procedure.id
        );

        return toolResult(
          `Diagnostic procedure created.\n\n` +
          `Title: ${procedure.title}\n` +
          `Equipment: ${procedure.equipmentType} | Symptom: ${procedure.symptom}\n` +
          `Steps: ${params.steps.length}\n` +
          `Embedding: generated and stored for semantic search\n` +
          `ID: ${procedure.id}`
        );
      } catch (err: any) {
        return toolResult(`Error creating diagnostic: ${err.message}`, true);
      }
    }
  );
}
