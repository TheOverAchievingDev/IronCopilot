import OpenAI from 'openai';

// Lazy-initialized — avoids crash at startup if OPENAI_API_KEY isn't set yet
let _openai: OpenAI | null = null;

function getClient(): OpenAI {
  if (!_openai) {
    _openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  return _openai;
}

/**
 * Generate a 1536-dimension embedding using OpenAI text-embedding-3-small.
 * Used for semantic search on document chunks, repair records, and diagnostics.
 */
export async function generateEmbedding(text: string): Promise<number[]> {
  const response = await getClient().embeddings.create({
    model: 'text-embedding-3-small',
    input: text.slice(0, 8000), // Stay within token limits
  });
  return response.data[0].embedding;
}
