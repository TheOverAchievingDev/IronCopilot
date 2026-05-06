import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import prisma from '../lib/prisma.js';
import { toolResult } from '../lib/formatters.js';
import type { PTDataPoint } from '../types/index.js';

export function registerSpecTools(server: McpServer) {

  // ── lookup_refrigerant ─────────────────────────────────────
  server.tool(
    'lookup_refrigerant',
    'Look up refrigerant data including pressure-temperature chart, safety classification, handling requirements, and EPA regulations.',
    {
      refrigerant: z.string().describe('Refrigerant designation (e.g., "R-404A", "R-290")'),
      temperature_f: z.number().optional().describe('Get saturation pressure at a specific temperature (°F)'),
    },
    async (params) => {
      try {
        const data = await prisma.refrigerantData.findUnique({
          where: { refrigerant: params.refrigerant },
        });

        if (!data) {
          // Try case-insensitive search
          const found = await prisma.refrigerantData.findFirst({
            where: { refrigerant: { equals: params.refrigerant, mode: 'insensitive' } },
          });
          if (!found) {
            return toolResult(`Refrigerant "${params.refrigerant}" not found in database. Available refrigerants can be checked with get_stats.`, true);
          }
          return formatRefrigerantOutput(found, params.temperature_f);
        }

        return formatRefrigerantOutput(data, params.temperature_f);
      } catch (err: any) {
        return toolResult(`Error looking up refrigerant: ${err.message}`, true);
      }
    }
  );

  // ── lookup_equipment_specs ─────────────────────────────────
  server.tool(
    'lookup_equipment_specs',
    'Look up factory specifications for an equipment model — electrical, gas, refrigeration, and physical specs.',
    {
      manufacturer: z.string().describe('Manufacturer'),
      model_number: z.string().describe('Model number'),
    },
    async (params) => {
      try {
        const spec = await prisma.equipmentSpec.findUnique({
          where: {
            manufacturer_modelNumber: {
              manufacturer: params.manufacturer,
              modelNumber: params.model_number,
            },
          },
        });

        if (!spec) {
          // Try case-insensitive
          const found = await prisma.equipmentSpec.findFirst({
            where: {
              manufacturer: { equals: params.manufacturer, mode: 'insensitive' },
              modelNumber: { equals: params.model_number, mode: 'insensitive' },
            },
          });
          if (!found) {
            return toolResult(`No specs found for ${params.manufacturer} ${params.model_number}.`);
          }
          return toolResult(formatSpecOutput(found));
        }

        return toolResult(formatSpecOutput(spec));
      } catch (err: any) {
        return toolResult(`Error looking up specs: ${err.message}`, true);
      }
    }
  );

  // ── add_refrigerant ─────────────────────────────────────────
  server.tool(
    'add_refrigerant',
    'Add a new refrigerant to the reference database with PT chart data, safety classification, handling requirements, and EPA regulations.',
    {
      refrigerant: z.string().describe('Refrigerant designation (e.g., "R-404A", "R-290")'),
      chemical_name: z.string().optional().describe('Chemical name (e.g., "Tetrafluoroethane")'),
      type: z.string().describe('Refrigerant type: HFC, HCFC, HC, HFO, natural'),
      gwp: z.number().optional().describe('Global Warming Potential'),
      ozone: z.number().optional().describe('Ozone Depletion Potential'),
      flammability: z.string().optional().describe('Flammability: none, low, high'),
      safety_group: z.string().optional().describe('ASHRAE safety group (e.g., "A1", "A2L", "A3")'),
      pt_data: z.array(z.object({
        tempF: z.number(),
        psig: z.number(),
      })).describe('Pressure-temperature chart data as array of {tempF, psig} objects'),
      charge_limit: z.string().optional().describe('Charge limit info (e.g., "150g per IEC 60335-2-89")'),
      safety_notes: z.array(z.string()).optional().describe('Safety and handling notes'),
      epa_regulations: z.string().optional().describe('Relevant EPA 608 notes'),
    },
    async (params) => {
      try {
        const record = await prisma.refrigerantData.create({
          data: {
            refrigerant: params.refrigerant,
            chemicalName: params.chemical_name,
            type: params.type,
            gwp: params.gwp,
            ozone: params.ozone,
            flammability: params.flammability,
            safetyGroup: params.safety_group,
            ptData: params.pt_data,
            chargeLimit: params.charge_limit,
            safetyNotes: params.safety_notes || [],
            epaRegulations: params.epa_regulations,
          },
        });

        return toolResult(
          `Refrigerant added successfully.\n\n` +
          `${record.refrigerant}${record.chemicalName ? ` (${record.chemicalName})` : ''}\n` +
          `Type: ${record.type} | Safety Group: ${record.safetyGroup || 'N/A'}\n` +
          `GWP: ${record.gwp ?? 'N/A'} | ODP: ${record.ozone ?? 'N/A'}\n` +
          `PT Data: ${params.pt_data.length} data points\n` +
          `ID: ${record.id}`
        );
      } catch (err: any) {
        if (err.code === 'P2002') {
          return toolResult(`Refrigerant "${params.refrigerant}" already exists. Use lookup_refrigerant to view it.`, true);
        }
        return toolResult(`Error adding refrigerant: ${err.message}`, true);
      }
    }
  );

  // ── add_equipment_spec ─────────────────────────────────────
  server.tool(
    'add_equipment_spec',
    'Add or update factory specifications for an equipment model.',
    {
      manufacturer: z.string().describe('Manufacturer'),
      model_number: z.string().describe('Model number'),
      equipment_type: z.string().describe('Equipment type'),
      voltage: z.string().optional(),
      phase: z.string().optional(),
      hertz: z.string().optional(),
      fla: z.string().optional().describe('Full load amps'),
      lra: z.string().optional().describe('Locked rotor amps'),
      mca: z.string().optional().describe('Minimum circuit amps'),
      mopd: z.string().optional().describe('Max overcurrent protection device'),
      gas_type: z.string().optional().describe('natural or propane'),
      gas_btu_input: z.string().optional(),
      manifold_pressure: z.string().optional(),
      orifice_size: z.string().optional(),
      refrigerant_type: z.string().optional(),
      factory_charge: z.string().optional(),
      compressor_model: z.string().optional(),
      compressor_hp: z.string().optional(),
      metering: z.string().optional().describe('TXV, cap tube, EEV'),
      suction_pressure: z.string().optional(),
      head_pressure: z.string().optional(),
      superheat: z.string().optional(),
      subcool: z.string().optional(),
      dimensions: z.string().optional(),
      weight: z.string().optional(),
      connection_sizes: z.record(z.any()).optional(),
      notes: z.string().optional(),
      tags: z.array(z.string()).optional(),
    },
    async (params) => {
      try {
        const spec = await prisma.equipmentSpec.upsert({
          where: {
            manufacturer_modelNumber: {
              manufacturer: params.manufacturer,
              modelNumber: params.model_number,
            },
          },
          update: {
            equipmentType: params.equipment_type,
            voltage: params.voltage,
            phase: params.phase,
            hertz: params.hertz,
            fla: params.fla,
            lra: params.lra,
            mca: params.mca,
            mopd: params.mopd,
            gasType: params.gas_type,
            gasBtuInput: params.gas_btu_input,
            manifoldPressure: params.manifold_pressure,
            orificeSize: params.orifice_size,
            refrigerantType: params.refrigerant_type,
            factoryCharge: params.factory_charge,
            compressorModel: params.compressor_model,
            compressorHp: params.compressor_hp,
            metering: params.metering,
            suctionPressure: params.suction_pressure,
            headPressure: params.head_pressure,
            superheat: params.superheat,
            subcool: params.subcool,
            dimensions: params.dimensions,
            weight: params.weight,
            connectionSizes: params.connection_sizes || undefined,
            notes: params.notes,
            tags: params.tags || [],
          },
          create: {
            manufacturer: params.manufacturer,
            modelNumber: params.model_number,
            equipmentType: params.equipment_type,
            voltage: params.voltage,
            phase: params.phase,
            hertz: params.hertz,
            fla: params.fla,
            lra: params.lra,
            mca: params.mca,
            mopd: params.mopd,
            gasType: params.gas_type,
            gasBtuInput: params.gas_btu_input,
            manifoldPressure: params.manifold_pressure,
            orificeSize: params.orifice_size,
            refrigerantType: params.refrigerant_type,
            factoryCharge: params.factory_charge,
            compressorModel: params.compressor_model,
            compressorHp: params.compressor_hp,
            metering: params.metering,
            suctionPressure: params.suction_pressure,
            headPressure: params.head_pressure,
            superheat: params.superheat,
            subcool: params.subcool,
            dimensions: params.dimensions,
            weight: params.weight,
            connectionSizes: params.connection_sizes || undefined,
            notes: params.notes,
            tags: params.tags || [],
          },
        });

        return toolResult(
          `Equipment spec saved.\n\n` +
          formatSpecOutput(spec)
        );
      } catch (err: any) {
        return toolResult(`Error saving equipment spec: ${err.message}`, true);
      }
    }
  );
}

function formatRefrigerantOutput(data: any, temperatureF?: number) {
  const lines = [
    `${data.refrigerant}${data.chemicalName ? ` (${data.chemicalName})` : ''}`,
    `Type: ${data.type}`,
    `Safety Group: ${data.safetyGroup || 'N/A'}${data.flammability === 'high' ? ' — HIGHLY FLAMMABLE' : data.flammability === 'low' ? ' — Low flammability' : ''}`,
    `GWP: ${data.gwp ?? 'N/A'}`,
    `ODP: ${data.ozone ?? 'N/A'}`,
  ];

  if (data.chargeLimit) lines.push(`\nCharge Limit: ${data.chargeLimit}`);
  if (data.epaRegulations) lines.push(`EPA: ${data.epaRegulations}`);

  if (data.safetyNotes && data.safetyNotes.length > 0) {
    lines.push('\n!! Safety Notes:');
    data.safetyNotes.forEach((n: string) => lines.push(`  - ${n}`));
  }

  // PT data lookup
  const ptData = data.ptData as PTDataPoint[];
  if (temperatureF != null && Array.isArray(ptData) && ptData.length > 0) {
    // Find closest temperature or interpolate
    const exact = ptData.find(pt => pt.tempF === temperatureF);
    if (exact) {
      lines.push(`\nPT Data at ${temperatureF}°F: ${exact.psig} psig`);
    } else {
      // Find bracketing points for interpolation
      const sorted = [...ptData].sort((a, b) => a.tempF - b.tempF);
      const lower = sorted.filter(pt => pt.tempF <= temperatureF).pop();
      const upper = sorted.find(pt => pt.tempF >= temperatureF);

      if (lower && upper && lower !== upper) {
        const ratio = (temperatureF - lower.tempF) / (upper.tempF - lower.tempF);
        const interpolated = lower.psig + ratio * (upper.psig - lower.psig);
        lines.push(`\nPT Data at ${temperatureF}°F: ~${interpolated.toFixed(1)} psig (interpolated between ${lower.tempF}°F/${lower.psig} psig and ${upper.tempF}°F/${upper.psig} psig)`);
      } else if (lower) {
        lines.push(`\nPT Data: closest available is ${lower.tempF}°F = ${lower.psig} psig`);
      } else if (upper) {
        lines.push(`\nPT Data: closest available is ${upper.tempF}°F = ${upper.psig} psig`);
      }
    }
  } else if (Array.isArray(ptData) && ptData.length > 0) {
    // Show a sample of the PT chart
    const sorted = [...ptData].sort((a, b) => a.tempF - b.tempF);
    const sample = sorted.filter((_, i) => i % Math.max(1, Math.floor(sorted.length / 8)) === 0).slice(0, 8);
    lines.push('\nPT Chart (sample):');
    sample.forEach(pt => lines.push(`  ${pt.tempF}°F → ${pt.psig} psig`));
    if (sorted.length > 8) lines.push(`  (${sorted.length} data points total)`);
  }

  return toolResult(lines.join('\n'));
}

function formatSpecOutput(spec: any): string {
  const lines: string[] = [
    `${spec.manufacturer} ${spec.modelNumber} — ${spec.equipmentType}`,
    '',
  ];

  // Electrical
  const hasElectrical = spec.voltage || spec.phase || spec.hertz || spec.fla;
  if (hasElectrical) {
    lines.push('ELECTRICAL:');
    const elecParts = [];
    if (spec.voltage) elecParts.push(`Voltage: ${spec.voltage}`);
    if (spec.phase) elecParts.push(`Phase: ${spec.phase}`);
    if (spec.hertz) elecParts.push(`Hertz: ${spec.hertz}`);
    lines.push(`  ${elecParts.join(' | ')}`);
    const ampParts = [];
    if (spec.fla) ampParts.push(`FLA: ${spec.fla}`);
    if (spec.lra) ampParts.push(`LRA: ${spec.lra}`);
    if (spec.mca) ampParts.push(`MCA: ${spec.mca}`);
    if (spec.mopd) ampParts.push(`MOPD: ${spec.mopd}`);
    if (ampParts.length > 0) lines.push(`  ${ampParts.join(' | ')}`);
  } else {
    lines.push('ELECTRICAL: N/A');
  }

  // Gas
  const hasGas = spec.gasType || spec.gasBtuInput || spec.manifoldPressure;
  if (hasGas) {
    lines.push('\nGAS:');
    if (spec.gasType) lines.push(`  Type: ${spec.gasType}`);
    if (spec.gasBtuInput) lines.push(`  BTU Input: ${spec.gasBtuInput}`);
    if (spec.manifoldPressure) lines.push(`  Manifold Pressure: ${spec.manifoldPressure}`);
    if (spec.orificeSize) lines.push(`  Orifice: ${spec.orificeSize}`);
  } else {
    lines.push('\nGAS: N/A');
  }

  // Refrigeration
  const hasRefrig = spec.refrigerantType || spec.factoryCharge || spec.compressorModel;
  if (hasRefrig) {
    lines.push('\nREFRIGERATION:');
    if (spec.refrigerantType) lines.push(`  Refrigerant: ${spec.refrigerantType}`);
    if (spec.factoryCharge) lines.push(`  Factory Charge: ${spec.factoryCharge}`);
    if (spec.compressorModel) lines.push(`  Compressor: ${spec.compressorModel}${spec.compressorHp ? ` (${spec.compressorHp})` : ''}`);
    if (spec.metering) lines.push(`  Metering: ${spec.metering}`);
    if (spec.suctionPressure) lines.push(`  Suction Pressure: ${spec.suctionPressure}`);
    if (spec.headPressure) lines.push(`  Head Pressure: ${spec.headPressure}`);
    if (spec.superheat) lines.push(`  Superheat: ${spec.superheat}`);
    if (spec.subcool) lines.push(`  Subcool: ${spec.subcool}`);
  } else {
    lines.push('\nREFRIGERATION: N/A');
  }

  // Physical
  const hasPhysical = spec.dimensions || spec.weight;
  if (hasPhysical) {
    lines.push('\nPHYSICAL:');
    if (spec.dimensions) lines.push(`  Dimensions: ${spec.dimensions}`);
    if (spec.weight) lines.push(`  Weight: ${spec.weight}`);
    if (spec.connectionSizes) lines.push(`  Connections: ${JSON.stringify(spec.connectionSizes)}`);
  }

  if (spec.notes) lines.push(`\nNotes: ${spec.notes}`);
  lines.push(`\nID: ${spec.id}`);

  return lines.join('\n');
}
