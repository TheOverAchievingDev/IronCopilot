import prisma from './prisma.js';
import { generateEmbedding } from './embeddings.js';

interface DocSearchRow {
  chunk_id: string;
  document_id: string;
  content: string;
  chunk_index: number;
  page_number: number | null;
  section: string | null;
  title: string;
  doc_type: string;
  manufacturer: string | null;
  page_image_url: string | null;
  similarity: number;
}

/**
 * Hybrid search across document chunks.
 *
 * Runs three retrievers in parallel and fuses results with Reciprocal Rank Fusion:
 *   1. Dense vector (semantic) — best for paraphrased / conceptual queries
 *   2. Postgres full-text (BM25-like) — best for keyword / phrase queries
 *   3. Trigram similarity — best for part numbers, model numbers, fault codes
 *
 * The `similarity` field on returned rows is the original cosine similarity
 * (or 0 for chunks that only matched via FTS/trgm) — kept for backwards compat.
 */
export async function searchDocumentChunks(
  query: string,
  options: {
    manufacturer?: string;
    docType?: string;
    modelNumber?: string;
    limit?: number;
  } = {},
) {
  const limit = Math.min(options.limit ?? 5, 10);
  const candidatesPerRetriever = Math.max(limit * 3, 15);

  const embedding = await generateEmbedding(query);
  const vectorStr = `[${embedding.join(',')}]`;

  // Build shared WHERE clauses for document-level filters
  const filterConditions: string[] = [];
  const filterParams: any[] = [];
  if (options.manufacturer) {
    filterParams.push(`%${options.manufacturer}%`);
    filterConditions.push(`d.manufacturer ILIKE $${filterParams.length}`);
  }
  if (options.docType) {
    filterParams.push(options.docType);
    filterConditions.push(`d.doc_type = $${filterParams.length}`);
  }
  if (options.modelNumber) {
    filterParams.push(options.modelNumber);
    filterConditions.push(`$${filterParams.length} = ANY(d.model_numbers)`);
  }

  const baseSelect = `
    dc.id as chunk_id,
    dc.document_id,
    dc.content,
    dc.chunk_index,
    dc.page_number,
    dc.section,
    d.title,
    d.doc_type,
    d.manufacturer,
    dp.image_url as page_image_url
  `;

  const baseFrom = `
    document_chunks dc
    JOIN documents d ON dc.document_id = d.id
    LEFT JOIN document_pages dp
      ON dp.document_id = dc.document_id AND dp.page_number = dc.page_number
  `;

  // Each retriever returns rows with the base columns. We append filter params
  // after the retriever-specific params, so $N indexing is consistent.
  const buildWhere = (extra: string[], baseParamCount: number) => {
    const filterShifted = filterConditions.map((c) =>
      c.replace(/\$(\d+)/g, (_, n) => `$${parseInt(n, 10) + baseParamCount}`),
    );
    const all = [...extra, ...filterShifted];
    return all.length ? `WHERE ${all.join(' AND ')}` : '';
  };

  // 1. Dense vector
  const vectorPromise = prisma.$queryRawUnsafe<DocSearchRow[]>(
    `SELECT ${baseSelect}, 1 - (dc.embedding <=> $1::vector) as similarity
     FROM ${baseFrom}
     ${buildWhere([], 2)}
     ORDER BY dc.embedding <=> $1::vector
     LIMIT $2`,
    vectorStr,
    candidatesPerRetriever,
    ...filterParams,
  );

  // 2. Full-text (websearch_to_tsquery handles user input safely — quotes, OR, etc.)
  const ftsPromise = prisma.$queryRawUnsafe<DocSearchRow[]>(
    `SELECT ${baseSelect}, 0::float8 as similarity
     FROM ${baseFrom}
     ${buildWhere([`dc.content_tsv @@ websearch_to_tsquery('english', $1)`], 2)}
     ORDER BY ts_rank_cd(dc.content_tsv, websearch_to_tsquery('english', $1)) DESC
     LIMIT $2`,
    query,
    candidatesPerRetriever,
    ...filterParams,
  );

  // 3. Trigram (catches "P/N 60125901", "E-15", etc. that FTS tokenizes poorly)
  const trgmPromise = prisma.$queryRawUnsafe<DocSearchRow[]>(
    `SELECT ${baseSelect}, 0::float8 as similarity
     FROM ${baseFrom}
     ${buildWhere([`dc.content % $1`], 2)}
     ORDER BY similarity(dc.content, $1) DESC
     LIMIT $2`,
    query,
    candidatesPerRetriever,
    ...filterParams,
  );

  const [vectorRows, ftsRows, trgmRows] = await Promise.all([
    vectorPromise,
    ftsPromise,
    trgmPromise,
  ]);

  // Reciprocal Rank Fusion: score = Σ weight / (k + rank)
  const k = 60;
  const weights = { vector: 1.0, fts: 0.7, trgm: 0.5 };
  const scores = new Map<string, number>();
  const rowById = new Map<string, DocSearchRow>();

  const addRows = (rows: DocSearchRow[], weight: number) => {
    rows.forEach((row, i) => {
      const id = row.chunk_id;
      scores.set(id, (scores.get(id) ?? 0) + weight / (k + i + 1));
      // Keep the row with the highest cosine similarity (only vectorRows have real values)
      const existing = rowById.get(id);
      if (!existing || row.similarity > existing.similarity) rowById.set(id, row);
    });
  };

  addRows(vectorRows, weights.vector);
  addRows(ftsRows, weights.fts);
  addRows(trgmRows, weights.trgm);

  return Array.from(scores.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => rowById.get(id)!);
}

/**
 * Search repair records by semantic similarity.
 */
export async function searchRepairRecordsByVector(
  query: string,
  options: {
    manufacturer?: string;
    modelNumber?: string;
    equipmentType?: string;
    customerName?: string;
    dateFrom?: string;
    dateTo?: string;
    limit?: number;
  } = {}
) {
  const limit = Math.min(options.limit ?? 5, 20);
  const embedding = await generateEmbedding(query);
  const vectorStr = `[${embedding.join(',')}]`;

  const conditions: string[] = ['r.embedding IS NOT NULL'];
  const params: any[] = [vectorStr, limit];
  let paramIdx = 3;

  if (options.manufacturer) {
    conditions.push(`r.manufacturer ILIKE $${paramIdx}`);
    params.push(`%${options.manufacturer}%`);
    paramIdx++;
  }
  if (options.modelNumber) {
    conditions.push(`r.model_number ILIKE $${paramIdx}`);
    params.push(`%${options.modelNumber}%`);
    paramIdx++;
  }
  if (options.equipmentType) {
    conditions.push(`r.equipment_type = $${paramIdx}`);
    params.push(options.equipmentType);
    paramIdx++;
  }
  if (options.customerName) {
    conditions.push(`r.customer_name ILIKE $${paramIdx}`);
    params.push(`%${options.customerName}%`);
    paramIdx++;
  }
  if (options.dateFrom) {
    conditions.push(`r.job_date >= $${paramIdx}::timestamp`);
    params.push(options.dateFrom);
    paramIdx++;
  }
  if (options.dateTo) {
    conditions.push(`r.job_date <= $${paramIdx}::timestamp`);
    params.push(options.dateTo);
    paramIdx++;
  }

  const whereClause = conditions.length > 0
    ? `WHERE ${conditions.join(' AND ')}`
    : '';

  const results = await prisma.$queryRawUnsafe<Array<{
    id: string;
    work_order_number: string | null;
    manufacturer: string;
    model_number: string;
    serial_number: string | null;
    equipment_type: string;
    customer_name: string;
    site_address: string | null;
    reported_symptom: string;
    diagnostic_steps: string | null;
    root_cause: string;
    failed_component: string | null;
    repair_action: string;
    labor_hours: number | null;
    outcome: string;
    tech_notes: string | null;
    tags: string[];
    job_date: Date;
    similarity: number;
  }>>(
    `SELECT
      r.id,
      r.work_order_number,
      r.manufacturer,
      r.model_number,
      r.serial_number,
      r.equipment_type,
      r.customer_name,
      r.site_address,
      r.reported_symptom,
      r.diagnostic_steps,
      r.root_cause,
      r.failed_component,
      r.repair_action,
      r.labor_hours,
      r.outcome,
      r.tech_notes,
      r.tags,
      r.job_date,
      1 - (r.embedding <=> $1::vector) as similarity
    FROM repair_records r
    ${whereClause}
    ORDER BY r.embedding <=> $1::vector
    LIMIT $2`,
    ...params
  );

  return results;
}

/**
 * Search diagnostic procedures by semantic similarity.
 */
export async function searchDiagnosticsByVector(
  query: string,
  options: {
    equipmentType?: string;
    manufacturer?: string;
    modelNumber?: string;
    symptom?: string;
    limit?: number;
  } = {}
) {
  const limit = Math.min(options.limit ?? 3, 10);
  const embedding = await generateEmbedding(query);
  const vectorStr = `[${embedding.join(',')}]`;

  const conditions: string[] = ['dp.embedding IS NOT NULL'];
  const params: any[] = [vectorStr, limit];
  let paramIdx = 3;

  if (options.equipmentType) {
    conditions.push(`dp.equipment_type = $${paramIdx}`);
    params.push(options.equipmentType);
    paramIdx++;
  }
  if (options.manufacturer) {
    conditions.push(`dp.manufacturer ILIKE $${paramIdx}`);
    params.push(`%${options.manufacturer}%`);
    paramIdx++;
  }
  if (options.modelNumber) {
    conditions.push(`$${paramIdx} = ANY(dp.model_numbers)`);
    params.push(options.modelNumber);
    paramIdx++;
  }
  if (options.symptom) {
    conditions.push(`dp.symptom ILIKE $${paramIdx}`);
    params.push(`%${options.symptom}%`);
    paramIdx++;
  }

  const whereClause = conditions.length > 0
    ? `WHERE ${conditions.join(' AND ')}`
    : '';

  const results = await prisma.$queryRawUnsafe<Array<{
    id: string;
    title: string;
    manufacturer: string | null;
    model_numbers: string[];
    equipment_type: string;
    symptom: string;
    steps: any;
    required_tools: string[];
    safety_warnings: string[];
    estimated_time: string | null;
    notes: string | null;
    similarity: number;
  }>>(
    `SELECT
      dp.id,
      dp.title,
      dp.manufacturer,
      dp.model_numbers,
      dp.equipment_type,
      dp.symptom,
      dp.steps,
      dp.required_tools,
      dp.safety_warnings,
      dp.estimated_time,
      dp.notes,
      1 - (dp.embedding <=> $1::vector) as similarity
    FROM diagnostic_procedures dp
    ${whereClause}
    ORDER BY dp.embedding <=> $1::vector
    LIMIT $2`,
    ...params
  );

  return results;
}
