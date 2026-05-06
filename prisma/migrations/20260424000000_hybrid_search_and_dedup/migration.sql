-- Content-hash dedup
ALTER TABLE "documents" ADD COLUMN "content_hash" TEXT;
CREATE UNIQUE INDEX "documents_content_hash_key" ON "documents"("content_hash");

-- Trigram extension for substring/fuzzy matching (part numbers, fault codes)
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Full-text search column on document_chunks
ALTER TABLE "document_chunks"
  ADD COLUMN "content_tsv" tsvector
  GENERATED ALWAYS AS (to_tsvector('english', "content")) STORED;

-- GIN index for full-text search ranking
CREATE INDEX "document_chunks_content_tsv_idx"
  ON "document_chunks" USING GIN ("content_tsv");

-- GIN trigram index for substring matching
CREATE INDEX "document_chunks_content_trgm_idx"
  ON "document_chunks" USING GIN ("content" gin_trgm_ops);
