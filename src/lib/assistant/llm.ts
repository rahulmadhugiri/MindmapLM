// src/lib/assistant/llm.ts
import OpenAI from "openai";

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// Model mappings for assistant system
const MODEL_CONFIGS = {
  "gpt-4": { provider: "openai", model: "gpt-4" },
  "gpt-4-turbo": { provider: "openai", model: "gpt-4-turbo" },
  "gpt-4o": { provider: "openai", model: "gpt-4o" },
  "gpt-4o-mini": { provider: "openai", model: "gpt-4o-mini" },
  "gpt-3.5-turbo": { provider: "openai", model: "gpt-3.5-turbo" },
} as const;

const DEFAULT_MODEL = "gpt-4o-mini";

export async function askLLM(model: string, system: string, user: string) {
  // Normalize model name and get config
  const normalizedModel = model?.toLowerCase().trim() || DEFAULT_MODEL;
  const config = MODEL_CONFIGS[normalizedModel as keyof typeof MODEL_CONFIGS] || MODEL_CONFIGS[DEFAULT_MODEL];

  try {
    if (config.provider === "openai") {
      const completion = await openai.chat.completions.create({
        model: config.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        max_tokens: 6000, // Allow long-form plans and answers
        temperature: 0.2, // Low temperature for consistent planning
      });

      const result = completion.choices[0]?.message?.content;
      if (!result) {
        throw new Error("Empty response from OpenAI");
      }

      return result;
    }

    throw new Error(`Unsupported provider: ${config.provider}`);

  } catch (error) {
    console.error(`Error calling LLM with model ${normalizedModel}:`, error);
    
    // If the specified model fails, try the default model once
    if (normalizedModel !== DEFAULT_MODEL) {
      console.log(`Falling back to default model: ${DEFAULT_MODEL}`);
      return askLLM(DEFAULT_MODEL, system, user);
    }

    throw new Error(`LLM call failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

