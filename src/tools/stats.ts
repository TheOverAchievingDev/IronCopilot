import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import prisma from '../lib/prisma.js';
import { toolResult } from '../lib/formatters.js';

export function registerStatsTools(server: McpServer) {

  server.tool(
    'get_stats',
    'Get summary statistics about the knowledge base — total documents, repair records, parts, equipment units, and diagnostics.',
    {},
    async () => {
      try {
        const [
          documents,
          chunks,
          repairRecords,
          parts,
          partsWithCrossRefs,
          equipment,
          customers,
          diagnostics,
          refrigerants,
          specs,
        ] = await Promise.all([
          prisma.document.count(),
          prisma.documentChunk.count(),
          prisma.repairRecord.count(),
          prisma.part.count(),
          prisma.partCrossRef.count(),
          prisma.equipment.count(),
          prisma.equipment.groupBy({ by: ['customerName'], _count: true }).then(r => r.length),
          prisma.diagnosticProcedure.count(),
          prisma.refrigerantData.count(),
          prisma.equipmentSpec.count(),
        ]);

        const output = [
          'IronCopilot Knowledge Base Stats:',
          `  Technical Documents: ${documents} (${chunks} chunks)`,
          `  Repair Records: ${repairRecords}`,
          `  Parts Catalog: ${parts} parts (${partsWithCrossRefs} cross-refs)`,
          `  Equipment Registry: ${equipment} units across ${customers} customers`,
          `  Diagnostic Procedures: ${diagnostics}`,
          `  Refrigerant Data: ${refrigerants} refrigerants loaded`,
          `  Equipment Specs: ${specs} models`,
        ];

        return toolResult(output.join('\n'));
      } catch (err: any) {
        return toolResult(`Error fetching stats: ${err.message}`, true);
      }
    }
  );
}
