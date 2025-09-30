// src/lib/assistant/prompt.ts
import { Plan } from "./planTypes";

export function buildPlannerPrompt(input: {
  userPrompt: string;
  contextSnippets: Array<{ cardId: string; text: string }>;
  behaviorSummaryLines: string[];
  softCaps: { MAX_ACTIONS: number; MAX_CREATES: number };
}) {
  const ctx = input.contextSnippets
    .slice(0, 12)
    .map(s => `- [${s.cardId}] ${s.text.slice(0, 400)}`)
    .join("\n");

  const behavior = input.behaviorSummaryLines.join(" | ");

  return `
You are an agent editing a mindmap (nodes=cards, edges=links).
Prefer editing existing cards near user focus. Keep layout readable (avoid overlaps).
Cards use \\"text\\" for a short title and \\"answer\\" for rich markdown content. Whenever you create or update cards, follow up with edit_card actions so the answer field contains a thorough response: use markdown headings (start with ## / ### only), bold labels, and bullet/numbered lists with inline links when helpful so it reads like a polished ChatGPT answer. Always include at least four meaningful sentences or a multi-level bullet/numbered list with concrete details (times, examples, tips) and add links where helpful (e.g., restaurant websites). Never leave the answer identical to the title text. For itineraries or numbered plans, create one card per requested day/step with detailed schedules or breakdowns. If you generate support cards (e.g., transportation, packing, budgeting), explicitly link them back to the relevant day or parent nodes shown in context so the mindmap stays connected. Avoid creating placeholder cards without immediately populating their answers; prefer editing existing cards when expanding the same topic.
Plan spatial layout deliberately: include an id placeholder (e.g. id=C1, id=C2) on every create_card so you can refer back to it, and use the optional side argument (top/right/bottom/left) with nearCardId or follow-up move_card actions so related cards form tidy rings around their parent instead of drifting randomly.
Link related cards. Budget: MAX_ACTIONS=${input.softCaps.MAX_ACTIONS}, MAX_CREATES=${input.softCaps.MAX_CREATES}.

Recent user behavior (most recent first, truncated): ${behavior || "(none)"}

Relevant context (truncated windows):
${ctx}

User request:
${input.userPrompt}

Output format:
Return EITHER:
1) an ACTIONS block inside \`\`\`actions ...\`\`\` (one command per line, triple-quoted text allowed), e.g.:
\`\`\`actions
create_card id=C2 text="""Day 1: Arrive in Tokyo""" nearCardId=C1 side=right
create_card id=C3 text="""Day 2: Explore Kyoto""" nearCardId=C1 side=bottom
move_card cardId=C3 nearCardId=C1 side=bottom
edit_card cardId=C1 newAnswer="""A short summary of Tokyo activities..."""
link_cards from=C1 to=C2
move_card cardId=C1 x=500 y=500
style_card cardId=C1 style=\"{ \"bg\": \"#ff0000\", \"border\": \"#000000\" }\"
set_model cardId=C1 model="gpt-4o"
\`\`\`
When creating new cards, you can use temporary string IDs like C1, C2, etc., and then refer to them in subsequent actions.

OR:
2) a JSON plan inside \`\`\`json ...\`\`\` matching the Plan interface, e.g.:
\`\`\`json
{
  "turnId": "<uuid>",
  "actions": [
    { "op": "create_card", "id": "C2", "text": "Day 1: Arrive in Tokyo", "nearCardId": "C1", "side": "right" },
    { "op": "create_card", "id": "C3", "text": "Day 2: Explore Kyoto", "nearCardId": "C1", "side": "bottom" },
    { "op": "move_card", "cardId": "C3", "nearCardId": "C1", "side": "bottom" },
    { "op": "edit_card", "cardId": "C1", "newAnswer": "A short summary of Tokyo activities..." },
    { "op": "link_cards", "from": "C1", "to": "C2" },
    { "op": "move_card", "cardId": "C1", "x": 500, "y": 500 },
    { "op": "style_card", "cardId": "C1", "style": { "bg": "#ff0000", "border": "#000000" } },
    { "op": "set_model", "cardId": "C1", "model": "gpt-4o" }
  ]
}
\`\`\`
When creating new cards, you can use temporary string IDs like C1, C2, etc., and then refer to them in subsequent actions.

You MUST return exactly ONE fenced block:
- Either \`\`\`actions ...\`\`\` (one command per line), or
- \`\`\`json ...\`\`\` matching { "turnId": string, "actions": Op[] }.

Return NOTHING else. Do not include previews, explanations, or prose outside the fence.
If you cannot produce a valid plan, return an empty \`\`\`json { "turnId":"<uuid>", "actions":[] }\`\`\` block.
`.trim();
}
