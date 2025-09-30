import { embedText } from "@/lib/embeddings";
import { askLLM } from "./llm";

export type AgentGoal = {
  id: string;
  description: string;
  targetCardIds: string[];
  requiredOutcomes: string[];
};

export type GoalExtractionResult = {
  goals: AgentGoal[];
  raw: string;
};

const GOAL_SYSTEM_PROMPT = `You are a planning analyst for a mindmap assistant. Given an instruction and a list of cards, describe the concrete goals the agent must achieve.
Return strict JSON: {"goals": [{"id": "goal-1", "description": string, "targetCardIds": string[], "requiredOutcomes": string[]}]}.
- Use short ids (goal-1, goal-2,...).
- targetCardIds must be taken from the provided list (or [] if new cards are required).
- requiredOutcomes should describe observable checks (e.g., "card shows lunch options for Day 2 under $20" or "transport card links to Day 3").
Do not include commentary.`;

export async function deriveAgentGoals(input: {
  instruction: string;
  cards: Array<{ id: string; text?: string; answer?: string }>;
  model: string;
}): Promise<GoalExtractionResult> {
  const { instruction, cards, model } = input;
  const lines: string[] = [];
  for (const card of cards) {
    const title = (card.text || "").replace(/\s+/g, " ").slice(0, 120);
    const summary = (card.answer || "").replace(/\s+/g, " ").slice(0, 180);
    lines.push(`- ${card.id}: ${title}${summary ? ` | ${summary}` : ""}`);
  }
  const cardList = lines.join("\n");
  const response = await askLLM(model, GOAL_SYSTEM_PROMPT, `Instruction:\n${instruction}\n\nCards:\n${cardList}`);
  try {
    const jsonBlock = response.match(/```json\s*([\s\S]*?)```/i);
    const parsed = JSON.parse(jsonBlock ? jsonBlock[1] : response);
    const goals: AgentGoal[] = Array.isArray(parsed?.goals)
      ? parsed.goals.map((g: any, idx: number) => ({
          id: typeof g.id === "string" ? g.id : `goal-${idx + 1}`,
          description: String(g.description || "Goal"),
          targetCardIds: Array.isArray(g.targetCardIds) ? g.targetCardIds.map((v: any) => String(v)) : [],
          requiredOutcomes: Array.isArray(g.requiredOutcomes)
            ? g.requiredOutcomes.map((v: any) => String(v))
            : [String(g.description || "")],
        }))
      : [];
    return { goals, raw: response };
  } catch (err) {
    console.error("Failed to parse goals", err, response);
    return { goals: [], raw: response };
  }
}

export async function embedCards(cards: Array<{ id: string; text?: string; answer?: string }>) {
  const embeddings = new Map<string, number[]>();
  await Promise.all(
    cards.map(async (card) => {
      const content = (card.answer || card.text || "").slice(0, 2000);
      if (!content) return;
      try {
        const vec = await embedText(content);
        embeddings.set(String(card.id), vec);
      } catch (err) {
        console.warn("embedCards failed", card.id, err);
      }
    })
  );
  return embeddings;
}

export function cosineSimilarity(a: number[] | undefined, b: number[] | undefined) {
  if (!a || !b || a.length !== b.length) return -1;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (!normA || !normB) return -1;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
