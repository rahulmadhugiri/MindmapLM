import OpenAI from "openai";

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// System prompt for the mindmap context
const SYSTEM_PROMPT = `You are helping expand a mindmap. Use "Mindmap Context" if relevant. Be concise, avoid repetition, connect to prior ideas, and call out conflicts.`;

// Model mappings and configurations
const MODEL_CONFIGS = {
  // OpenAI models
  "gpt-4": { provider: "openai", model: "gpt-4", maxTokens: 300 },
  "gpt-4-turbo": { provider: "openai", model: "gpt-4-turbo", maxTokens: 300 },
  "gpt-4o": { provider: "openai", model: "gpt-4o", maxTokens: 300 },
  "gpt-4o-mini": { provider: "openai", model: "gpt-4o-mini", maxTokens: 300 },
  "gpt-3.5-turbo": { provider: "openai", model: "gpt-3.5-turbo", maxTokens: 300 },
  
  // Legacy/custom mappings from the mindmap
  "gpt-5": { provider: "openai", model: "gpt-4o", maxTokens: 300 }, // Map gpt-5 to gpt-4o
} as const;

// Default model fallback
const DEFAULT_MODEL = "gpt-4o-mini";

/**
 * Call the appropriate LLM based on the model string
 * Respects per-card model selection with fallback to default
 */
export async function callLLM(
  model: string | undefined, 
  finalPrompt: string
): Promise<string> {
  // Normalize model name and get config
  const normalizedModel = model?.toLowerCase().trim() || DEFAULT_MODEL;
  const config = MODEL_CONFIGS[normalizedModel as keyof typeof MODEL_CONFIGS] || MODEL_CONFIGS[DEFAULT_MODEL];

  try {
    if (config.provider === "openai") {
      const completion = await openai.chat.completions.create({
        model: config.model,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: finalPrompt }
        ],
        max_tokens: config.maxTokens,
        temperature: 0.7,
      });

      const result = completion.choices[0]?.message?.content;
      if (!result) {
        throw new Error("Empty response from OpenAI");
      }

      return result;
    }

    // Future: Add other providers here (Anthropic, etc.)
    throw new Error(`Unsupported provider: ${config.provider}`);

  } catch (error) {
    console.error(`Error calling LLM with model ${normalizedModel}:`, error);
    
    // If the specified model fails, try the default model once
    if (normalizedModel !== DEFAULT_MODEL) {
      console.log(`Falling back to default model: ${DEFAULT_MODEL}`);
      return callLLM(DEFAULT_MODEL, finalPrompt);
    }

    throw new Error(`LLM call failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Get available models for the frontend
 */
export function getAvailableModels(): string[] {
  return Object.keys(MODEL_CONFIGS);
}

/**
 * Validate if a model is supported
 */
export function isValidModel(model: string): boolean {
  return model.toLowerCase().trim() in MODEL_CONFIGS;
}

/**
 * Call LLM for structured JSON responses
 * Specifically designed for the planning system with JSON parsing
 */
export async function callLLMJson({ 
  system, 
  user, 
  model = "gpt-4o-mini" 
}: { 
  system: string; 
  user: string; 
  model?: string;
}): Promise<any> {
  // Normalize model name and get config
  const normalizedModel = model?.toLowerCase().trim() || DEFAULT_MODEL;
  const config = MODEL_CONFIGS[normalizedModel as keyof typeof MODEL_CONFIGS] || MODEL_CONFIGS[DEFAULT_MODEL];

  try {
    if (config.provider === "openai") {
      const completion = await openai.chat.completions.create({
        model: config.model,
        messages: [
          { role: "system", content: system + "\n\nYou MUST respond with valid JSON only. No explanations, no markdown, no text outside the JSON." },
          { role: "user", content: user }
        ],
        max_tokens: 1000, // Higher token limit for JSON responses
        temperature: 0.1, // Very low temperature for consistent JSON
        response_format: { type: "json_object" }, // Force JSON response format
      });

      const result = completion.choices[0]?.message?.content;
      if (!result) {
        throw new Error("Empty response from OpenAI");
      }

      // Parse JSON response
      try {
        return JSON.parse(result);
      } catch (parseError) {
        // Try to clean up common JSON formatting issues
        let cleanedResult = result.trim();
        
        // Remove markdown code blocks if present
        if (cleanedResult.startsWith("```json")) {
          cleanedResult = cleanedResult.replace(/^```json\s*/, "").replace(/\s*```$/, "");
        } else if (cleanedResult.startsWith("```")) {
          cleanedResult = cleanedResult.replace(/^```\s*/, "").replace(/\s*```$/, "");
        }

        try {
          return JSON.parse(cleanedResult);
        } catch (secondParseError) {
          console.error("Failed to parse LLM JSON response:", result);
          throw new Error(`Invalid JSON response from LLM: ${parseError instanceof Error ? parseError.message : String(parseError)}`);
        }
      }
    }

    // Future: Add other providers here (Anthropic, etc.)
    throw new Error(`Unsupported provider: ${config.provider}`);

  } catch (error) {
    console.error(`Error calling LLM JSON with model ${normalizedModel}:`, error);
    
    // If the specified model fails, try the default model once
    if (normalizedModel !== DEFAULT_MODEL) {
      console.log(`Falling back to default model: ${DEFAULT_MODEL}`);
      return callLLMJson({ system, user, model: DEFAULT_MODEL });
    }

    throw new Error(`LLM JSON call failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
