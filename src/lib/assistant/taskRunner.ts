import { embedText } from "@/lib/embeddings";
import { cosineSimilarity } from "./goals";

export type Task = {
  id: string;
  description: string;
  targetCards: string[];
  actions: string[];
};

export type TaskState = {
  completed: boolean;
  issues: string[];
};

export async function evaluateTask(task: Task, map: { cards?: any[]; edges?: any[] }) {
  const cards = Array.isArray(map.cards) ? map.cards : [];
  const cardIndex = new Map(cards.map(card => [String(card.id), card]));
  const embeddings = new Map<string, number[]>();

  await Promise.all(
    task.targetCards.map(async targetId => {
      const card = cardIndex.get(targetId);
      if (!card) return;
      const content = (card.answer || card.text || "").slice(0, 2000);
      if (!content) return;
      try {
        const vec = await embedText(content);
        embeddings.set(targetId, vec);
      } catch (err) {
        console.warn("evaluateTask embedding failed", targetId, err);
      }
    })
  );

  const issues: string[] = [];

  for (const action of task.actions) {
    const actionVec = await embedText(action.slice(0, 1000));
    let bestScore = -Infinity;
    let bestId: string | null = null;
    for (const [cardId, vec] of embeddings.entries()) {
      const score = cosineSimilarity(actionVec, vec);
      if (score > bestScore) {
        bestScore = score;
        bestId = cardId;
      }
    }
    if (!bestId || bestScore < 0.65) {
      issues.push(`Action not satisfied: ${action}`);
    }
  }

  return {
    completed: issues.length === 0,
    issues,
  } as TaskState;
}
