-- Enable pgvector extension (must run before creating tables with vector columns)
CREATE EXTENSION IF NOT EXISTS vector;

-- Technical Documents
CREATE TABLE "documents" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "doc_type" TEXT NOT NULL,
    "manufacturer" TEXT,
    "model_numbers" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "source_url" TEXT,
    "file_name" TEXT,
    "page_count" INTEGER,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "document_chunks" (
    "id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "chunk_index" INTEGER NOT NULL,
    "page_number" INTEGER,
    "section" TEXT,
    "embedding" vector(1536) NOT NULL,
    "token_count" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "document_chunks_pkey" PRIMARY KEY ("id")
);

-- Repair History
CREATE TABLE "repair_records" (
    "id" TEXT NOT NULL,
    "work_order_number" TEXT,
    "zoho_wo_id" TEXT,
    "equipment_id" TEXT,
    "manufacturer" TEXT NOT NULL,
    "model_number" TEXT NOT NULL,
    "serial_number" TEXT,
    "equipment_type" TEXT NOT NULL,
    "customer_name" TEXT NOT NULL,
    "site_address" TEXT,
    "reported_symptom" TEXT NOT NULL,
    "diagnostic_steps" TEXT,
    "root_cause" TEXT NOT NULL,
    "failed_component" TEXT,
    "repair_action" TEXT NOT NULL,
    "labor_hours" DOUBLE PRECISION,
    "outcome" TEXT NOT NULL,
    "tech_notes" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "job_date" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "embedding" vector(1536),
    CONSTRAINT "repair_records_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "repair_parts" (
    "id" TEXT NOT NULL,
    "repair_record_id" TEXT NOT NULL,
    "part_number" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unit_cost" DOUBLE PRECISION,
    "supplier" TEXT,
    CONSTRAINT "repair_parts_pkey" PRIMARY KEY ("id")
);

-- Parts Catalog
CREATE TABLE "parts" (
    "id" TEXT NOT NULL,
    "part_number" TEXT NOT NULL,
    "manufacturer" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "specs" JSONB,
    "fits_models" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "fits_equip_types" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "preferred_supplier" TEXT,
    "estimated_cost" DOUBLE PRECISION,
    "lead_time_days" INTEGER,
    "zoho_item_id" TEXT,
    "notes" TEXT,
    "discontinued" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "parts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "part_cross_refs" (
    "id" TEXT NOT NULL,
    "primary_part_id" TEXT NOT NULL,
    "alternate_part_id" TEXT NOT NULL,
    "relationship" TEXT NOT NULL,
    "notes" TEXT,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "part_cross_refs_pkey" PRIMARY KEY ("id")
);

-- Equipment Registry
CREATE TABLE "equipment" (
    "id" TEXT NOT NULL,
    "manufacturer" TEXT NOT NULL,
    "model_number" TEXT NOT NULL,
    "serial_number" TEXT,
    "equipment_type" TEXT NOT NULL,
    "customer_name" TEXT NOT NULL,
    "site_name" TEXT,
    "site_address" TEXT,
    "zoho_company_id" TEXT,
    "zoho_asset_id" TEXT,
    "refrigerant_type" TEXT,
    "refrigerant_charge" TEXT,
    "electrical_spec" TEXT,
    "gas_pressure" TEXT,
    "btu_rating" TEXT,
    "install_date" TIMESTAMP(3),
    "warranty_expires" TIMESTAMP(3),
    "last_service_date" TIMESTAMP(3),
    "condition" TEXT,
    "access_notes" TEXT,
    "known_issues" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "equipment_pkey" PRIMARY KEY ("id")
);

-- Diagnostic Procedures
CREATE TABLE "diagnostic_procedures" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "manufacturer" TEXT,
    "model_numbers" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "equipment_type" TEXT NOT NULL,
    "symptom" TEXT NOT NULL,
    "steps" JSONB NOT NULL,
    "required_tools" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "safety_warnings" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "estimated_time" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "notes" TEXT,
    "embedding" vector(1536),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "diagnostic_procedures_pkey" PRIMARY KEY ("id")
);

-- Refrigerant Data
CREATE TABLE "refrigerant_data" (
    "id" TEXT NOT NULL,
    "refrigerant" TEXT NOT NULL,
    "chemical_name" TEXT,
    "type" TEXT NOT NULL,
    "gwp" INTEGER,
    "ozone" DOUBLE PRECISION,
    "flammability" TEXT,
    "safety_group" TEXT,
    "pt_data" JSONB NOT NULL,
    "charge_limit" TEXT,
    "safety_notes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "epa_regulations" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "refrigerant_data_pkey" PRIMARY KEY ("id")
);

-- Equipment Specs
CREATE TABLE "equipment_specs" (
    "id" TEXT NOT NULL,
    "manufacturer" TEXT NOT NULL,
    "model_number" TEXT NOT NULL,
    "equipment_type" TEXT NOT NULL,
    "voltage" TEXT,
    "phase" TEXT,
    "hertz" TEXT,
    "fla" TEXT,
    "lra" TEXT,
    "mca" TEXT,
    "mopd" TEXT,
    "gas_type" TEXT,
    "gas_btu_input" TEXT,
    "manifold_pressure" TEXT,
    "orifice_size" TEXT,
    "refrigerant_type" TEXT,
    "factory_charge" TEXT,
    "compressor_model" TEXT,
    "compressor_hp" TEXT,
    "metering" TEXT,
    "suction_pressure" TEXT,
    "head_pressure" TEXT,
    "superheat" TEXT,
    "subcool" TEXT,
    "dimensions" TEXT,
    "weight" TEXT,
    "connection_sizes" JSONB,
    "notes" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "equipment_specs_pkey" PRIMARY KEY ("id")
);

-- Indexes
CREATE INDEX "documents_manufacturer_idx" ON "documents"("manufacturer");
CREATE INDEX "documents_doc_type_idx" ON "documents"("doc_type");
CREATE INDEX "document_chunks_document_id_idx" ON "document_chunks"("document_id");

CREATE INDEX "repair_records_manufacturer_model_number_idx" ON "repair_records"("manufacturer", "model_number");
CREATE INDEX "repair_records_equipment_type_idx" ON "repair_records"("equipment_type");
CREATE INDEX "repair_records_customer_name_idx" ON "repair_records"("customer_name");
CREATE INDEX "repair_records_job_date_idx" ON "repair_records"("job_date");

CREATE UNIQUE INDEX "parts_part_number_key" ON "parts"("part_number");
CREATE INDEX "parts_manufacturer_idx" ON "parts"("manufacturer");
CREATE INDEX "parts_category_idx" ON "parts"("category");

CREATE UNIQUE INDEX "part_cross_refs_primary_part_id_alternate_part_id_key" ON "part_cross_refs"("primary_part_id", "alternate_part_id");

CREATE INDEX "equipment_customer_name_idx" ON "equipment"("customer_name");
CREATE INDEX "equipment_manufacturer_model_number_idx" ON "equipment"("manufacturer", "model_number");
CREATE INDEX "equipment_equipment_type_idx" ON "equipment"("equipment_type");

CREATE INDEX "diagnostic_procedures_equipment_type_idx" ON "diagnostic_procedures"("equipment_type");
CREATE INDEX "diagnostic_procedures_symptom_idx" ON "diagnostic_procedures"("symptom");

CREATE UNIQUE INDEX "refrigerant_data_refrigerant_key" ON "refrigerant_data"("refrigerant");
CREATE UNIQUE INDEX "equipment_specs_manufacturer_model_number_key" ON "equipment_specs"("manufacturer", "model_number");
CREATE INDEX "equipment_specs_equipment_type_idx" ON "equipment_specs"("equipment_type");

-- Foreign keys
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "repair_records" ADD CONSTRAINT "repair_records_equipment_id_fkey" FOREIGN KEY ("equipment_id") REFERENCES "equipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "repair_parts" ADD CONSTRAINT "repair_parts_repair_record_id_fkey" FOREIGN KEY ("repair_record_id") REFERENCES "repair_records"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "part_cross_refs" ADD CONSTRAINT "part_cross_refs_primary_part_id_fkey" FOREIGN KEY ("primary_part_id") REFERENCES "parts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "part_cross_refs" ADD CONSTRAINT "part_cross_refs_alternate_part_id_fkey" FOREIGN KEY ("alternate_part_id") REFERENCES "parts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
