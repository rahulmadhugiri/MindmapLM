import { askLLM } from "./llm";

export type LayoutPlan = {
  planId: string;
  cards: Array<{
    id: string;
    title: string;
    summary: string;
    linkTo?: string[];
    reuse?: string[];
  }>;
};

const SYSTEM_PROMPT = `You are a layout strategist for a mindmap tutor. Given an instruction and the current map summary, propose the minimal set of cards that should exist (with short titles and one-sentence summaries) and how they should link.
Respond with strict JSON of the form {"planId": "...", "cards": [{"id": "C1", "title": "...", "summary": "...", "linkTo": ["C2"], "reuse": ["existingCardId"]}, ...]}. Use C1/C2 placeholders for new cards.`;

export async function proposeLayout(input: {
  instruction: string;
  mapSummary: string;
  model: string;
}): Promise<LayoutPlan | null> {
  try {
    const response = await askLLM(input.model, SYSTEM_PROMPT, `Instruction:\n${input.instruction}\n\nCurrent map overview:\n${input.mapSummary}`);
    const jsonBlock = response.match(/```json\s*([\s\S]*?)```/i);
    const parsed = JSON.parse(jsonBlock ? jsonBlock[1] : response);
    if (!parsed || !Array.isArray(parsed.cards)) return null;
    return {
      planId: typeof parsed.planId === "string" ? parsed.planId : String(Date.now()),
      cards: parsed.cards.map((card: any, idx: number) => ({
        id: typeof card.id === "string" ? card.id : `C${idx + 1}`,
        title: String(card.title || `Card ${idx + 1}`),
        summary: String(card.summary || ""),
        linkTo: Array.isArray(card.linkTo) ? card.linkTo.map((v: any) => String(v)) : [],
        reuse: Array.isArray(card.reuse) ? card.reuse.map((v: any) => String(v)) : [],
      })),
    };
  } catch (err) {
    console.warn("proposeLayout failed", err);
    return null;
  }
}
