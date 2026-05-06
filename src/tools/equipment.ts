import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import prisma from '../lib/prisma.js';
import { formatDate, toolResult } from '../lib/formatters.js';

function formatEquipment(e: any, index?: number): string {
  const prefix = index != null ? `[${index}] ` : '';
  const lines = [
    `${prefix}${e.manufacturer} ${e.modelNumber} — ${e.equipmentType}`,
  ];
  if (e.serialNumber) lines.push(`Serial: ${e.serialNumber}`);
  lines.push(`Customer: ${e.customerName}${e.siteName ? ` (${e.siteName})` : ''}`);
  if (e.siteAddress) lines.push(`Address: ${e.siteAddress}`);
  if (e.refrigerantType) lines.push(`Refrigerant: ${e.refrigerantType}${e.refrigerantCharge ? `, ${e.refrigerantCharge}` : ''}`);
  if (e.gasPressure) lines.push(`Gas: ${e.gasPressure}${e.btuRating ? `, ${e.btuRating}` : ''}`);
  if (e.electricalSpec) lines.push(`Electrical: ${e.electricalSpec}`);
  if (e.condition) lines.push(`Condition: ${e.condition}`);
  if (e.installDate) lines.push(`Installed: ${formatDate(e.installDate)}`);
  if (e.warrantyExpires) lines.push(`Warranty Expires: ${formatDate(e.warrantyExpires)}`);
  if (e.lastServiceDate) lines.push(`Last Service: ${formatDate(e.lastServiceDate)}`);
  if (e.accessNotes) lines.push(`Access Notes: ${e.accessNotes}`);
  if (e.knownIssues) lines.push(`Known Issues: ${e.knownIssues}`);
  if (e.tags && e.tags.length > 0) lines.push(`Tags: ${e.tags.join(', ')}`);
  lines.push(`ID: ${e.id}`);
  return lines.join('\n');
}

export function registerEquipmentTools(server: McpServer) {

  // ── search_equipment ───────────────────────────────────────
  server.tool(
    'search_equipment',
    'Search the installed equipment registry by customer, model, equipment type, or location. Use this to find what equipment is at a customer site and its technical details.',
    {
      customer_name: z.string().optional().describe('Customer name (partial match)'),
      manufacturer: z.string().optional().describe('Equipment manufacturer'),
      model_number: z.string().optional().describe('Model number'),
      equipment_type: z.string().optional().describe('Equipment type'),
      serial_number: z.string().optional().describe('Serial number'),
      limit: z.number().optional().describe('Number of results (default 10)'),
    },
    async (params) => {
      try {
        const limit = Math.min(params.limit ?? 10, 50);
        const where: any = {};

        if (params.customer_name) where.customerName = { contains: params.customer_name, mode: 'insensitive' };
        if (params.manufacturer) where.manufacturer = { contains: params.manufacturer, mode: 'insensitive' };
        if (params.model_number) where.modelNumber = { contains: params.model_number, mode: 'insensitive' };
        if (params.equipment_type) where.equipmentType = params.equipment_type;
        if (params.serial_number) where.serialNumber = { contains: params.serial_number, mode: 'insensitive' };

        const equipment = await prisma.equipment.findMany({
          where,
          take: limit,
          orderBy: [{ customerName: 'asc' }, { manufacturer: 'asc' }],
        });

        if (equipment.length === 0) {
          return toolResult('No matching equipment found.');
        }

        const output = [`Found ${equipment.length} unit(s):\n`];
        equipment.forEach((e, i) => {
          output.push(formatEquipment(e, i + 1));
          output.push('');
        });

        return toolResult(output.join('\n'));
      } catch (err: any) {
        return toolResult(`Error searching equipment: ${err.message}`, true);
      }
    }
  );

  // ── register_equipment ─────────────────────────────────────
  server.tool(
    'register_equipment',
    'Add a new piece of equipment to the registry. Use this when encountering a unit at a customer site for the first time.',
    {
      manufacturer: z.string().describe('Manufacturer'),
      model_number: z.string().describe('Model'),
      serial_number: z.string().optional().describe('Serial'),
      equipment_type: z.string().describe('Type'),
      customer_name: z.string().describe('Customer'),
      site_name: z.string().optional().describe('Specific location name'),
      site_address: z.string().optional().describe('Address'),
      refrigerant_type: z.string().optional().describe('Refrigerant type'),
      refrigerant_charge: z.string().optional().describe('Factory or measured charge'),
      electrical_spec: z.string().optional().describe('Voltage/phase/hertz'),
      gas_pressure: z.string().optional().describe('Gas type and manifold pressure'),
      btu_rating: z.string().optional().describe('BTU input'),
      install_date: z.string().optional().describe('ISO date'),
      warranty_expires: z.string().optional().describe('ISO date'),
      condition: z.string().optional().describe('good, fair, poor, condemned'),
      access_notes: z.string().optional().describe('Access notes'),
      known_issues: z.string().optional().describe('Known problems'),
      tags: z.array(z.string()).optional().describe('Tags'),
      zoho_company_id: z.string().optional().describe('Zoho FSM company ID'),
    },
    async (params) => {
      try {
        const equip = await prisma.equipment.create({
          data: {
            manufacturer: params.manufacturer,
            modelNumber: params.model_number,
            serialNumber: params.serial_number,
            equipmentType: params.equipment_type,
            customerName: params.customer_name,
            siteName: params.site_name,
            siteAddress: params.site_address,
            refrigerantType: params.refrigerant_type,
            refrigerantCharge: params.refrigerant_charge,
            electricalSpec: params.electrical_spec,
            gasPressure: params.gas_pressure,
            btuRating: params.btu_rating,
            installDate: params.install_date ? new Date(params.install_date) : undefined,
            warrantyExpires: params.warranty_expires ? new Date(params.warranty_expires) : undefined,
            condition: params.condition,
            accessNotes: params.access_notes,
            knownIssues: params.known_issues,
            tags: params.tags || [],
            zohoCompanyId: params.zoho_company_id,
          },
        });

        return toolResult(
          `Equipment registered.\n\n` +
          formatEquipment(equip)
        );
      } catch (err: any) {
        return toolResult(`Error registering equipment: ${err.message}`, true);
      }
    }
  );

  // ── update_equipment ───────────────────────────────────────
  server.tool(
    'update_equipment',
    'Update an existing equipment record (condition, service date, known issues, specs, etc.).',
    {
      equipment_id: z.string().describe('Equipment ID'),
      manufacturer: z.string().optional(),
      model_number: z.string().optional(),
      serial_number: z.string().optional(),
      equipment_type: z.string().optional(),
      customer_name: z.string().optional(),
      site_name: z.string().optional(),
      site_address: z.string().optional(),
      refrigerant_type: z.string().optional(),
      refrigerant_charge: z.string().optional(),
      electrical_spec: z.string().optional(),
      gas_pressure: z.string().optional(),
      btu_rating: z.string().optional(),
      install_date: z.string().optional(),
      warranty_expires: z.string().optional(),
      last_service_date: z.string().optional(),
      condition: z.string().optional(),
      access_notes: z.string().optional(),
      known_issues: z.string().optional(),
      tags: z.array(z.string()).optional(),
    },
    async (params) => {
      try {
        const data: any = {};
        if (params.manufacturer !== undefined) data.manufacturer = params.manufacturer;
        if (params.model_number !== undefined) data.modelNumber = params.model_number;
        if (params.serial_number !== undefined) data.serialNumber = params.serial_number;
        if (params.equipment_type !== undefined) data.equipmentType = params.equipment_type;
        if (params.customer_name !== undefined) data.customerName = params.customer_name;
        if (params.site_name !== undefined) data.siteName = params.site_name;
        if (params.site_address !== undefined) data.siteAddress = params.site_address;
        if (params.refrigerant_type !== undefined) data.refrigerantType = params.refrigerant_type;
        if (params.refrigerant_charge !== undefined) data.refrigerantCharge = params.refrigerant_charge;
        if (params.electrical_spec !== undefined) data.electricalSpec = params.electrical_spec;
        if (params.gas_pressure !== undefined) data.gasPressure = params.gas_pressure;
        if (params.btu_rating !== undefined) data.btuRating = params.btu_rating;
        if (params.install_date !== undefined) data.installDate = new Date(params.install_date);
        if (params.warranty_expires !== undefined) data.warrantyExpires = new Date(params.warranty_expires);
        if (params.last_service_date !== undefined) data.lastServiceDate = new Date(params.last_service_date);
        if (params.condition !== undefined) data.condition = params.condition;
        if (params.access_notes !== undefined) data.accessNotes = params.access_notes;
        if (params.known_issues !== undefined) data.knownIssues = params.known_issues;
        if (params.tags !== undefined) data.tags = params.tags;

        const equip = await prisma.equipment.update({
          where: { id: params.equipment_id },
          data,
        });

        return toolResult(`Equipment updated.\n\n` + formatEquipment(equip));
      } catch (err: any) {
        if (err.code === 'P2025') {
          return toolResult(`Equipment not found: ${params.equipment_id}`, true);
        }
        return toolResult(`Error updating equipment: ${err.message}`, true);
      }
    }
  );
}
