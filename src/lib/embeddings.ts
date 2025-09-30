import OpenAI from "openai";

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

/**
 * Embeds text using OpenAI's text-embedding-3-large model (for retrieval queries)
 * Trims input to ~8k characters to stay within model limits
 */
export async function embedText(text: string): Promise<number[]> {
  if (!text || !text.trim()) {
    throw new Error("Text is required for embedding");
  }

  // Trim to approximately 8k characters to stay within token limits
  const trimmedText = text.trim().slice(0, 8000);

  try {
    const response = await openai.embeddings.create({
      model: "text-embedding-3-small",
      input: trimmedText,
    });

    return response.data[0].embedding;
  } catch (error) {
    console.error("Error creating embedding:", error);
    throw new Error(`Failed to create embedding: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Embeds text for storage using OpenAI's text-embedding-3-small model (more cost-effective)
 * Used for storing node answers/responses in the vector database
 */
export async function embedTextForStorage(text: string): Promise<number[]> {
  if (!text || !text.trim()) {
    throw new Error("Text is required for embedding");
  }

  // Trim to approximately 8k characters to stay within token limits
  const trimmedText = text.trim().slice(0, 8000);

  try {
    const response = await openai.embeddings.create({
      model: "text-embedding-3-small",
      input: trimmedText,
    });

    return response.data[0].embedding;
  } catch (error) {
    console.error("Error creating storage embedding:", error);
    throw new Error(`Failed to create storage embedding: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Embeds text using OpenAI's text-embedding-3-small model with guaranteed 1536 dimensions
 * Specifically designed for Pinecone integration with consistent dimensionality
 */
export async function embedText1536(text: string): Promise<number[]> {
  if (!text || !text.trim()) {
    throw new Error("Text is required for embedding");
  }

  // Trim to approximately 8k characters to stay within token limits
  const trimmedText = text.trim().slice(0, 8000);

  try {
    const response = await openai.embeddings.create({
      model: "text-embedding-3-small",
      input: trimmedText,
    });

    const embedding = response.data[0].embedding;
    
    // Verify dimension consistency
    if (embedding.length !== 1536) {
      throw new Error(`Expected 1536 dimensions, got ${embedding.length}`);
    }

    return embedding;
  } catch (error) {
    console.error("Error creating 1536D embedding:", error);
    throw new Error(`Failed to create 1536D embedding: ${error instanceof Error ? error.message : String(error)}`);
  }
}
