import type { RankedNode } from "./retrieval";

export type PackingOptions = {
  maxTokens: number;        // Total token budget (default ~6000)
  minScore: number;         // Minimum relevance score (default 0.25)
  perItemTokenCap: number;  // Max tokens per item (default ~450)
};

export type PackingResult = {
  context: string;
  used: RankedNode[];
};

/**
 * Rough token estimation (conservative approximation)
 * Uses character count with a conservative factor since we don't have a tokenizer
 */
function estimateTokens(text: string): number {
  // Conservative estimate: ~4 characters per token on average
  // This errs on the side of caution to avoid exceeding limits
  return Math.ceil(text.length / 4);
}

/**
 * Clip text to a maximum token count
 */
function clipToTokens(text: string, maxTokens: number): string {
  const estimatedTokens = estimateTokens(text);
  if (estimatedTokens <= maxTokens) {
    return text;
  }

  // Calculate how many characters we can keep
  const targetChars = maxTokens * 4; // Conservative conversion back to chars
  return text.slice(0, targetChars) + "...";
}

/**
 * Pack relevant context items into a token-budgeted string
 * Filters by minimum score, clips each item, and greedily packs to maxTokens
 */
export function packForTokens(
  items: RankedNode[],
  options: Partial<PackingOptions> = {}
): PackingResult {
  const {
    maxTokens = 6000,
    minScore = 0.25,
    perItemTokenCap = 450,
  } = options;

  // Filter by minimum score
  const filtered = items.filter(item => item.score >= minScore);
  
  if (!filtered.length) {
    return {
      context: "",
      used: [],
    };
  }

  const used: RankedNode[] = [];
  const contextParts: string[] = [];
  let totalTokens = 0;

  for (const item of filtered) {
    // Clip the item text to per-item token cap
    const clippedText = clipToTokens(item.text, perItemTokenCap);
    const itemTokens = estimateTokens(clippedText);

    // Check if adding this item would exceed the budget
    if (totalTokens + itemTokens > maxTokens) {
      break; // Stop packing, budget exceeded
    }

    // Add the item
    contextParts.push(`[Node ${item.id}] ${clippedText}`);
    used.push({
      ...item,
      text: clippedText, // Store the clipped version
    });
    totalTokens += itemTokens;
  }

  return {
    context: contextParts.join("\n\n"),
    used,
  };
}

/**
 * Build the final prompt with packed context
 */
export function buildFinalPrompt(packedContext: string, userPrompt: string): string {
  const contextSection = packedContext 
    ? `Mindmap Context (selected, may be partial):\n---\n${packedContext}\n---\n\n`
    : `Mindmap Context (selected, may be partial):\n---\n(none)\n---\n\n`;

  return `${contextSection}User Prompt:\n${userPrompt}`;
}
