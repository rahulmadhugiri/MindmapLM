// src/app/api/assistant/answer/route.ts
import { NextResponse } from "next/server";
import { adminDb } from "@/lib/serverFirebase";
import { embedText } from "@/lib/embeddings";           // you already have this
import { pineconeQuery } from "@/lib/retrieval";        // your existing vector query
import { rankWithContext } from "@/lib/retrieval";
import { getRecentBehaviorEvents, computeFocusBias } from "@/lib/assistant/focus";
import { buildPlannerPrompt } from "@/lib/assistant/prompt";
import { pickModel } from "@/lib/assistant/router";
import { askLLM } from "@/lib/assistant/llm";
import { compilePlan, enforceCaps } from "@/lib/assistant/planCompiler";
import { simulateOnShadow } from "@/lib/assistant/simulate";
import { commitMindmap, queueReembeddings } from "@/lib/assistant/commit";
import { Plan } from "@/lib/assistant/planTypes";
import { deriveAgentGoals, embedCards, AgentGoal, cosineSimilarity, GoalExtractionResult } from "@/lib/assistant/goals";
import { proposeLayout, LayoutPlan } from "@/lib/assistant/layoutPlanner";

function derivePlannerCaps(prompt: string) {
  const dayMatch = prompt.match(/(\d+)\s*(day|days)/i);
  const countFromPrompt = dayMatch ? Number.parseInt(dayMatch[1], 10) : undefined;
  const baseCreates = countFromPrompt && Number.isFinite(countFromPrompt)
    ? Math.min(Math.max(countFromPrompt, 4), 20)
    : 10;
  const maxCreates = baseCreates;
  const maxActions = Math.max(30, maxCreates * 4 + 6);
  return { MAX_ACTIONS: maxActions, MAX_CREATES: maxCreates };
}

function selectContextSnippets(options: {
  basePrompt: string;
  reranked: Array<{ cardId: string; text: string; score: number }>;
  workingMap: { cards?: any[] };
  topK: number;
  includeCardIds?: string[];
}) {
  const { basePrompt, reranked, workingMap, topK, includeCardIds = [] } = options;
  const limit = Math.min(12, topK);
  const cards = Array.isArray(workingMap.cards) ? workingMap.cards : [];
  const cardIndex = new Map(cards.map(card => [String(card.id), card]));

  const result: Array<{ cardId: string; text: string }> = [];
  const seen = new Set<string>();

  const pushSnippet = (cardId: string | number | undefined | null, text?: string) => {
    if (cardId == null) return;
    const id = String(cardId);
    if (seen.has(id)) return;
    if (!text) return;
    const snippet = text.slice(0, 600);
    if (!snippet.trim()) return;
    result.push({ cardId: id, text: snippet });
    seen.add(id);
  };

  const pushFromCard = (cardId: string | number | undefined | null) => {
    if (cardId == null) return;
    const card = cardIndex.get(String(cardId));
    if (!card) return;
    const source = (card.answer && String(card.answer).trim()) || (card.text && String(card.text).trim());
    pushSnippet(cardId, source);
  };

  for (const id of includeCardIds) {
    if (result.length >= limit) break;
    pushFromCard(id);
  }

  for (const item of reranked) {
    if (result.length >= limit) break;
    pushSnippet(item.cardId, item.text);
  }

  return result.slice(0, limit);
}

function buildMapSummary(map: { cards?: any[]; edges?: any[] }, maxCards = 40) {
  const cards = Array.isArray(map.cards) ? map.cards : [];
  const edges = Array.isArray(map.edges) ? map.edges : [];
  const adjacency = new Map<string, Set<string>>();
  for (const edge of edges) {
    const from = edge?.from != null ? String(edge.from) : null;
    const to = edge?.to != null ? String(edge.to) : null;
    if (!from || !to) continue;
    if (!adjacency.has(from)) adjacency.set(from, new Set());
    adjacency.get(from)!.add(to);
  }

  const lines: string[] = [];
  lines.push(`Total cards: ${cards.length}, edges: ${edges.length}`);

  const formatPreview = (value: any) => {
    if (!value) return "";
    return String(value).replace(/\s+/g, " ").slice(0, 160);
  };

  const limitedCards = cards.slice(0, maxCards);
  for (const card of limitedCards) {
    const id = card?.id != null ? String(card.id) : "(missing id)";
    const title = card?.text ? String(card.text).trim() : "(untitled)";
    lines.push(`- (${id}) ${title}`);
    const answerPreview = formatPreview(card?.answer);
    if (answerPreview) {
      lines.push(`  ans: ${answerPreview}`);
    }
    const neighbors = Array.from(adjacency.get(id) ?? []);
    if (neighbors.length) {
      lines.push(`  links: ${neighbors.join(", ")}`);
    }
  }

  if (cards.length > maxCards) {
    lines.push(`... (${cards.length - maxCards} more cards omitted)`);
  }

  return lines.join("\n");
}

function parseJsonBlock(raw: string) {
  if (typeof raw !== "string") return null;
  const fence = raw.match(/```json\s*([\s\S]*?)```/i);
  const candidate = fence ? fence[1] : raw;
  try {
    return JSON.parse(candidate);
  } catch {
    return null;
  }
}

type VerificationReport = {
  satisfied: boolean;
  missing: string[];
  notes: string;
  raw: string;
};

const PLACEHOLDER_REGEX = /^C\d+$/i;

async function verifyGoals(options: {
  goals: AgentGoal[];
  workingMap: { cards?: any[]; edges?: any[] };
  embeddings: Map<string, number[]>;
  requirementCache: Map<string, number[]>;
}): Promise<VerificationReport> {
  const { goals, workingMap, embeddings, requirementCache } = options;
  const cards = Array.isArray(workingMap.cards) ? workingMap.cards : [];
  const edges = Array.isArray(workingMap.edges) ? workingMap.edges : [];
  const cardIndex = new Map(cards.map(card => [String(card.id), card]));

  const adjacency = new Map<string, Set<string>>();
  const reverseAdjacency = new Map<string, Set<string>>();
  for (const edge of edges) {
    const from = edge?.from != null ? String(edge.from) : null;
    const to = edge?.to != null ? String(edge.to) : null;
    if (!from || !to) continue;
    if (!adjacency.has(from)) adjacency.set(from, new Set());
    adjacency.get(from)!.add(to);
    if (!reverseAdjacency.has(to)) reverseAdjacency.set(to, new Set());
    reverseAdjacency.get(to)!.add(from);
  }

  const embedRequirement = async (requirement: string) => {
    if (requirementCache.has(requirement)) return requirementCache.get(requirement)!;
    try {
      const vec = await embedText(requirement.slice(0, 1000));
      requirementCache.set(requirement, vec);
      return vec;
    } catch (err) {
      console.warn("Failed to embed requirement", requirement, err);
      requirementCache.set(requirement, []);
      return [];
    }
  };

  const ensureContent = (cardId: string) => {
    const card = cardIndex.get(cardId);
    if (!card) return "missing";
    const answer = (card.answer || "").trim();
    if (answer.length < 140) {
      return `Card ${card.text || cardId} needs richer content`;
    }
    return null;
  };

  const missing: string[] = [];
  const notes: string[] = [];
  const similarityThreshold = 0.7;

  for (const goal of goals) {
    const goalIssues: string[] = [];
    const candidateSet = new Set(goal.targetCardIds.map(id => String(id)));

    for (const candidate of candidateSet) {
      const issue = ensureContent(candidate);
      if (issue) goalIssues.push(issue);
    }

    for (const requirement of goal.requiredOutcomes) {
      const reqVec = await embedRequirement(requirement);
      if (!reqVec.length) {
        goalIssues.push(`Could not embed requirement: ${requirement}`);
        continue;
      }

      let bestId: string | null = null;
      let bestScore = -Infinity;
      for (const [cardId, vec] of embeddings.entries()) {
        if (!vec.length) continue;
        const score = cosineSimilarity(reqVec, vec);
        if (score > bestScore) {
          bestScore = score;
          bestId = cardId;
        }
      }

      if (!bestId || bestScore < similarityThreshold) {
        goalIssues.push(`No card satisfies requirement "${requirement}" (best similarity ${bestScore.toFixed(2)})`);
        continue;
      }

      const issue = ensureContent(bestId);
      if (issue) goalIssues.push(issue);

      if (candidateSet.size && !candidateSet.has(bestId)) {
        goalIssues.push(`Requirement "${requirement}" aligns with card ${bestId}, but goal expects ${Array.from(candidateSet).join(", ")}`);
      }

      if (/link/i.test(requirement)) {
        const neighbors = adjacency.get(bestId) || new Set();
        const reverseNeighbors = reverseAdjacency.get(bestId) || new Set();
        const expected = candidateSet.size ? Array.from(candidateSet) : goal.targetCardIds;
        if (expected.length) {
          let linked = false;
          for (const target of expected) {
            if (neighbors.has(target) || reverseNeighbors.has(target)) {
              linked = true;
              break;
            }
          }
          if (!linked) {
            goalIssues.push(`Requirement "${requirement}" expects links to ${expected.join(", ")}, but none were found.`);
          }
        }
      }
    }

    if (goalIssues.length) {
      missing.push(`Goal "${goal.description}": ${goalIssues.join(" | ")}`);
    }
  }

  const satisfied = missing.length === 0;
  if (!satisfied) notes.push("Goal verification failed");

  return {
    satisfied,
    missing,
    notes: notes.join(" | "),
    raw: JSON.stringify({ satisfied, missing, notes }),
  };
}

async function refreshEmbeddings(map: { cards?: any[] }, ids: Iterable<string>, embeddings: Map<string, number[]>) {
  const cards = Array.isArray(map.cards) ? map.cards : [];
  const cardIndex = new Map(cards.map(card => [String(card.id), card]));
  for (const id of ids) {
    const card = cardIndex.get(String(id));
    if (!card) continue;
    const content = (card.answer || card.text || "").slice(0, 2000);
    if (!content) {
      embeddings.delete(String(id));
      continue;
    }
    try {
      const vec = await embedText(content);
      embeddings.set(String(id), vec);
    } catch (err) {
      console.warn("refreshEmbeddings failed", id, err);
    }
  }
}

function normalizeTitle(value: string) {
  return value ? value.trim().toLowerCase() : "";
}

async function prepareLayoutActions(layout: LayoutPlan, map: { cards?: any[] }, embeddings: Map<string, number[]>) {
  const cards = Array.isArray(map.cards) ? map.cards : [];
  const existingByTitle = new Map<string, string>();
  const existingIds = new Set<string>();
  for (const card of cards) {
    const id = card?.id != null ? String(card.id) : "";
    if (!id) continue;
    existingIds.add(id);
    const title = normalizeTitle(card?.text || "");
    if (title && !existingByTitle.has(title)) existingByTitle.set(title, id);
  }

  const mapping = new Map<string, string>();
  const newPlaceholders: string[] = [];

  for (const card of layout.cards) {
    let resolved: string | null = null;
    for (const reuseId of card.reuse || []) {
      const candidate = String(reuseId);
      if (existingIds.has(candidate)) {
        resolved = candidate;
        break;
      }
    }
    if (!resolved) {
      const byTitle = existingByTitle.get(normalizeTitle(card.title));
      if (byTitle) resolved = byTitle;
    }
    if (!resolved && embeddings.size) {
      try {
        const targetVec = await embedText((card.summary || card.title).slice(0, 1200));
        let bestScore = -Infinity;
        let bestId: string | null = null;
        for (const [existingId, vec] of embeddings.entries()) {
          const score = cosineSimilarity(targetVec, vec);
          if (score > bestScore) {
            bestScore = score;
            bestId = existingId;
          }
        }
        if (bestId && bestScore >= 0.72) {
          resolved = bestId;
        }
      } catch (err) {
        console.warn("prepareLayoutActions embedding match failed", err);
      }
    }

    if (resolved) {
      mapping.set(card.id, resolved);
    } else {
      mapping.set(card.id, card.id);
      newPlaceholders.push(card.id);
    }
  }

  const resolveId = (placeholder: string) => mapping.get(placeholder) || placeholder;

  const computePositions = () => {
    const nodes = layout.cards.map(card => card.id);
    const incomingCount = new Map<string, number>();
    for (const node of nodes) incomingCount.set(node, 0);
    for (const card of layout.cards) {
      for (const target of card.linkTo || []) {
        if (!incomingCount.has(target)) incomingCount.set(target, 0);
        incomingCount.set(target, (incomingCount.get(target) || 0) + 1);
      }
    }

    const queue: string[] = [];
    for (const node of nodes) {
      if ((incomingCount.get(node) || 0) === 0) queue.push(node);
    }
    if (!queue.length) queue.push(nodes[0]);

    const levels = new Map<string, number>();
    const visited = new Set<string>();
    const graph = new Map<string, string[]>();
    for (const card of layout.cards) {
      graph.set(card.id, (card.linkTo || []).slice());
    }

    while (queue.length) {
      const node = queue.shift()!;
      visited.add(node);
      const level = levels.get(node) ?? 0;
      levels.set(node, level);
      for (const child of graph.get(node) || []) {
        const nextLevel = Math.max(levels.get(child) ?? 0, level + 1);
        levels.set(child, nextLevel);
        if (!visited.has(child)) queue.push(child);
      }
    }

    for (const node of nodes) {
      if (!levels.has(node)) levels.set(node, 0);
    }

    const layers = new Map<number, string[]>();
    for (const [node, level] of levels.entries()) {
      if (!layers.has(level)) layers.set(level, []);
      layers.get(level)!.push(node);
    }

    const spacingX = 520;
    const spacingY = 360;
    const positions = new Map<string, { x: number; y: number }>();
    const sortedLevels = Array.from(layers.keys()).sort((a, b) => a - b);
    sortedLevels.forEach((level, idx) => {
      const layerNodes = layers.get(level)!;
      layerNodes.sort();
      const width = (layerNodes.length - 1) * spacingX;
      const startX = -width / 2;
      layerNodes.forEach((node, colIdx) => {
        positions.set(node, {
          x: Math.round(startX + colIdx * spacingX),
          y: Math.round(idx * spacingY),
        });
      });
    });
    return positions;
  };

  const positions = computePositions();
  const actions: any[] = [];

  for (const card of layout.cards) {
    const mapped = mapping.get(card.id);
    if (mapped && mapped === card.id) {
      const linkTargets = (card.linkTo || []).map(resolveId).filter(Boolean);
      let nearId = linkTargets.find(id => id && !PLACEHOLDER_REGEX.test(id));
      if (!nearId && linkTargets.length) nearId = linkTargets[0];
      const pos = positions.get(card.id) || { x: 0, y: 0 };
      actions.push({
        op: "create_card",
        text: card.title,
        nearCardId: nearId,
        x: pos.x,
        y: pos.y,
      });
    }
  }

  for (const card of layout.cards) {
    const fromId = resolveId(card.id);
    for (const to of card.linkTo || []) {
      const toId = resolveId(to);
      if (!fromId || !toId || fromId === toId) continue;
      actions.push({ op: "link_cards", from: fromId, to: toId });
    }
  }

  return { actions, mapping, newPlaceholders };
}

function finalizeLayoutMapping(layout: LayoutPlan, mapping: Map<string, string>, newPlaceholders: string[], beforeCards: any[], afterCards: any[]) {
  const beforeIds = new Set(beforeCards.map(card => String(card.id)));
  const newCards = afterCards.filter(card => !beforeIds.has(String(card.id)));
  const used = new Set<string>();

  for (const placeholder of newPlaceholders) {
    const layoutCard = layout.cards.find(card => card.id === placeholder);
    const desiredTitle = normalizeTitle(layoutCard?.title || "");
    let match = newCards.find(card => !used.has(String(card.id)) && normalizeTitle(card.text || "") === desiredTitle);
    if (!match) {
      match = newCards.find(card => !used.has(String(card.id)));
    }
    if (match) {
      mapping.set(placeholder, String(match.id));
      used.add(String(match.id));
    }
  }

  return mapping;
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30; // Next.js route limit

export async function POST(req: Request) {
  try {
    const { userId, mindmapId, prompt, topK = 12, turnId } = await req.json();

    if (!userId || !mindmapId || !prompt) {
      return NextResponse.json(
        { success: false, error: "Missing userId, mindmapId or prompt" },
        { status: 400 }
      );
    }

    // 1) Gather current state + behavior using Admin SDK
    const mapRef = adminDb.collection("users").doc(userId).collection("mindmaps").doc(mindmapId);
    const mapSnap = await mapRef.get();
    if (!mapSnap.exists) {
      return NextResponse.json({ success: false, error: "Mindmap not found" }, { status: 404 });
    }
    const mapData = mapSnap.data() || {};
    let map = { cards: mapData.cards || [], edges: mapData.edges || [], viewport: mapData.viewport, model: mapData.model };
    const events = await getRecentBehaviorEvents(userId, mindmapId, 10);
    const { bias, summaryLines } = computeFocusBias(map.cards || [], events);

    const model = pickModel("layout");
    let cardsList = Array.isArray(map.cards) ? map.cards : [];
    let embeddings = new Map<string, number[]>();
    try {
      embeddings = await embedCards(cardsList);
    } catch (err) {
      console.warn("embedCards failed; continuing without precomputed embeddings", err);
      embeddings = new Map();
    }

    let goalResult: GoalExtractionResult = { goals: [], raw: "" };
    try {
      goalResult = await deriveAgentGoals({ instruction: prompt, cards: cardsList, model });
    } catch (err) {
      console.warn("deriveAgentGoals failed; proceeding with empty goal set", err);
      goalResult = { goals: [], raw: String(err) };
    }
    let goals = goalResult.goals || [];

    let layoutPlan: LayoutPlan | null = null;
    try {
      layoutPlan = await proposeLayout({ instruction: prompt, mapSummary: buildMapSummary(map), model });
    } catch (err) {
      console.warn("proposeLayout failed", err);
    }

    let layoutPreparation = null as null | { actions: any[]; mapping: Map<string, string>; newPlaceholders: string[] };
    let layoutMapping = new Map<string, string>();
    if (layoutPlan) {
      layoutPreparation = await prepareLayoutActions(layoutPlan, map, embeddings);
      layoutMapping = new Map(layoutPreparation.mapping);
      if (layoutPreparation.actions.length) {
        const beforeCards = Array.isArray(map.cards) ? [...map.cards] : [];
        const layoutSim = simulateOnShadow(map, layoutPreparation.actions);
        if (!layoutSim.ok) {
          console.warn("layout simulation failed", layoutSim.errors);
        } else {
          map = layoutSim.next;
          cardsList = Array.isArray(map.cards) ? map.cards : [];
          await refreshEmbeddings(map, (layoutSim.touchedCardIds || []).map((id: any) => String(id)), embeddings);
          layoutMapping = finalizeLayoutMapping(layoutPlan, layoutMapping, layoutPreparation.newPlaceholders, beforeCards, cardsList);
          embeddings = await embedCards(cardsList);
        }
      }
    }

    if (layoutPlan) {
      const layoutGoals = layoutPlan.cards.map((card, idx) => {
        const resolved = layoutMapping.get(card.id);
        const description = `Ensure structured card for ${card.title}`;
        const required: string[] = [`Card covers: ${card.summary}`];
        if (card.linkTo && card.linkTo.length) {
          required.push(`Card ${card.title} links to ${card.linkTo.join(", ")}`);
        }
        return {
          id: `layout-${idx + 1}`,
          description,
          targetCardIds: resolved ? [resolved] : (card.reuse || []).map(String),
          requiredOutcomes: required,
        } as AgentGoal;
      });
      goals = [...layoutGoals, ...goals];
    }

    const requirementCache = new Map<string, number[]>();
    const initialGoalSummaryParts: string[] = [];
    let layoutSummary = "";
    let layoutGuidance = "";

    if (layoutPlan) {
      layoutSummary = layoutPlan.cards.map(card => `${card.id}: ${card.title}`).join(" | ");
      layoutGuidance = layoutPlan.cards
        .map(card => {
          const links = card.linkTo && card.linkTo.length ? ` → ${card.linkTo.join(', ')}` : '';
          const reuse = card.reuse && card.reuse.length ? ` (reuse ${card.reuse.join(', ')})` : '';
          return `${card.id}: ${card.title}${links}${reuse}`;
        })
        .join('\n');
      if (layoutSummary) initialGoalSummaryParts.push(`Layout: ${layoutSummary}`);
    }
    if (goals.length) {
      initialGoalSummaryParts.push(goals.map(goal => goal.description).join(" | "));
    }
    const initialGoalSummary = initialGoalSummaryParts.filter(Boolean).join(" | ");
    const goalTargetIds = new Set<string>();
    for (const goal of goals) {
      for (const id of goal.targetCardIds) goalTargetIds.add(String(id));
    }

    // 2) Retrieval with bias
    const qEmb = await embedText(prompt);
    const rawHits = await pineconeQuery(qEmb, { topK, namespace: `${userId}:${mindmapId}` }); // keep your impl
    const hits = rawHits.map((h: any) => ({
      cardId: String(h.metadata.cardId),
      text: (h.metadata.windowText || h.metadata.answer || h.metadata.text || "").slice(0, 600),
      score: h.score,
    }));
    const reranked = rankWithContext(hits, { focusBias: bias });

    // 3) Iterative agent loop — plan ➜ simulate ➜ verify ➜ repeat (bounded)
    const caps = derivePlannerCaps(prompt);
    const system = `You plan and apply structured edits to a mindmap. Ensure cards end up with detailed markdown answers (use edit_card operations to fill them). Output either fenced JSON plan or fenced ACTIONS. Keep outputs short.`;

    const MAX_ITERATIONS = 3;
    let workingMap = JSON.parse(JSON.stringify(map));
    let outstandingSummary = initialGoalSummary;
    const aggregateReport = { created: 0, edited: 0, moved: 0, linked: 0, styled: 0, setModel: 0 };
    const aggregateTouchedCards = new Set<string>();
    const aggregateTouchedEdges = new Set<string>();
    const recentCardIds = new Set<string>();
    const recentCardQueue: string[] = [];
    const rememberCard = (id: string) => {
      if (!id) return;
      if (!recentCardIds.has(id)) {
        recentCardIds.add(id);
        recentCardQueue.push(id);
        if (recentCardQueue.length > 20) {
          const removed = recentCardQueue.shift();
          if (removed) recentCardIds.delete(removed);
        }
      }
    };

    const iterationDebug: Array<{
      iteration: number;
      contextIds: string[];
      rawPlanOutput: string;
      repairOutput: string;
      simulationErrors: string[];
      verification?: { satisfied: boolean; missing: string[]; notes: string; raw: string };
    }> = [];
    let finalPlan: Plan | null = null;
    let finalSim: any = null;
    let totalActions = 0;
    let instructionSatisfied = false;

    for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
      const iterationPrompt = outstandingSummary
        ? `${prompt}\n\nOutstanding adjustments from previous verification: ${outstandingSummary}`
        : prompt;

      const includeIds = new Set<string>(goalTargetIds);
      for (const id of recentCardIds) includeIds.add(id);
      if (layoutPlan) {
        for (const card of layoutPlan.cards) {
          for (const reuseId of card.reuse || []) includeIds.add(String(reuseId));
        }
      }

      const contextSnippets = selectContextSnippets({
        basePrompt: prompt,
        reranked,
        workingMap,
        topK,
        includeCardIds: Array.from(includeIds),
      });

      const iterationInstructions = layoutGuidance
        ? `${iterationPrompt}\n\nLayout plan (adhere to this structure):\n${layoutGuidance}`
        : iterationPrompt;

      const plannerUser = buildPlannerPrompt({
        userPrompt: iterationInstructions,
        contextSnippets,
        behaviorSummaryLines: summaryLines,
        softCaps: caps,
      });

      const rawPlan = await askLLM(model, system, plannerUser);
      let plan = compilePlan(rawPlan);
      const iterationRecord: {
        iteration: number;
        contextIds: string[];
        rawPlanOutput: string;
        repairOutput: string;
        simulationErrors: string[];
        verification?: { satisfied: boolean; missing: string[]; notes: string; raw: string };
      } = {
        iteration: iteration + 1,
        contextIds: contextSnippets.map(snippet => snippet.cardId),
        rawPlanOutput: rawPlan,
        repairOutput: "N/A",
        simulationErrors: [],
      };

      if (!plan || plan.actions.length === 0) {
        if (iteration === 0) {
          return NextResponse.json({
            success: false,
            error: "Planner did not return a valid ACTIONS/JSON block. No changes applied.",
            modelOutputPreview: rawPlan.slice(0, 500)
          }, { status: 400 });
        }
        iterationRecord.simulationErrors.push("Planner returned no actionable plan");
        iterationDebug.push(iterationRecord);
        break;
      }

      plan.turnId = String(turnId || plan.turnId || `${Date.now()}`);
      plan.actions = enforceCaps(plan.actions, caps);

      let sim = simulateOnShadow(workingMap, plan.actions);
      let repairOutput: string | null = null;

      if (!sim.ok) {
        const diag = (sim.errors || []).slice(0, 6).join("; ");
        iterationRecord.simulationErrors.push(`Simulation failed: ${diag}`);
        const capsSummary = `MAX_ACTIONS=${caps.MAX_ACTIONS}, MAX_CREATES=${caps.MAX_CREATES}`;
        const repairUser = `
Original user request: ${prompt}
Diagnostics from simulation: ${diag}
Return a corrected plan (JSON or ACTIONS) that avoids these issues. Keep within ${capsSummary}.

You MUST return exactly ONE fenced block:
- Either \`\`\`actions ...\`\`\` (one command per line), or
- \`\`\`json ...\`\`\` matching { "turnId": string, "actions": Op[] }.

Return NOTHING else. Do not include previews, explanations, or prose outside the fence.
If you cannot produce a valid plan, return an empty \`\`\`json { "turnId":"<uuid>", "actions":[] }\`\`\` block.
`;
        repairOutput = await askLLM(model, system, repairUser);
        const repairedPlan = compilePlan(repairOutput);
        if (!repairedPlan) {
          iterationRecord.repairOutput = repairOutput || "";
          iterationRecord.simulationErrors.push("Repair attempt did not produce a valid plan");
          iterationDebug.push(iterationRecord);
          outstandingSummary = `Simulation failed with: ${diag}. Previous repair attempt was invalid; produce a corrected plan that addresses these issues explicitly.`;
          continue;
        }
        repairedPlan.turnId = plan.turnId;
        repairedPlan.actions = enforceCaps(repairedPlan.actions, caps);
        const sim2 = simulateOnShadow(workingMap, repairedPlan.actions);
        if (!sim2.ok) {
          iterationRecord.repairOutput = repairOutput || "";
          iterationRecord.simulationErrors.push(`Repair simulation failed: ${(sim2.errors || []).slice(0, 6).join("; ")}`);
          iterationDebug.push(iterationRecord);
          outstandingSummary = `Initial simulation failed (${diag}) and repair attempt still violated constraints (${(sim2.errors || []).slice(0, 6).join("; ")}). Provide a new plan that resolves both.`;
          continue;
        }
        plan = repairedPlan;
        sim = sim2;
        iterationRecord.repairOutput = repairOutput || "";
      }

      if (sim.errors?.length) {
        iterationRecord.simulationErrors.push(...sim.errors);
      }

      workingMap = sim.next;
      finalPlan = plan;
      finalSim = sim;
      totalActions += plan.actions.length;

      if (sim.touchedCardIds?.length) {
        await refreshEmbeddings(workingMap, sim.touchedCardIds.map((id: any) => String(id)), embeddings);
      }

      aggregateReport.created += sim.report.created;
      aggregateReport.edited += sim.report.edited;
      aggregateReport.moved += sim.report.moved;
      aggregateReport.linked += sim.report.linked;
      aggregateReport.styled += sim.report.styled;
      aggregateReport.setModel += sim.report.setModel;

      for (const cardId of sim.touchedCardIds) {
        const id = String(cardId);
        aggregateTouchedCards.add(id);
        rememberCard(id);
      }
      for (const edgeId of sim.touchedEdgeIds || []) {
        if (edgeId != null) aggregateTouchedEdges.add(String(edgeId));
      }

      const verification = goals.length
        ? await verifyGoals({ goals, workingMap, embeddings, requirementCache })
        : { satisfied: true, missing: [], notes: "", raw: "{}" };
      iterationRecord.verification = verification;
      iterationDebug.push(iterationRecord);

      if (verification.satisfied) {
        instructionSatisfied = true;
        break;
      }

      const missingSummary = verification.missing?.length ? verification.missing.join(" | ") : "";
      const combined = [missingSummary, verification.notes].filter(Boolean).join(" | ");
      outstandingSummary = combined || "Goals remain unsatisfied. Address outstanding requirements explicitly.";
    }

    if (!finalSim || !finalPlan) {
      return NextResponse.json({
        success: false,
        error: "Planner could not produce an actionable plan after iterative attempts.",
        debug: { iterations: iterationDebug, goals, goalExtractionRaw: goalResult.raw, layoutPlan, layoutMapping: Object.fromEntries(layoutMapping) },
      }, { status: 200 });
    }

    await commitMindmap(userId, mindmapId, workingMap);
    await queueReembeddings(userId, mindmapId, Array.from(aggregateTouchedCards));

    const summary = `created:${aggregateReport.created} edited:${aggregateReport.edited} moved:${aggregateReport.moved} linked:${aggregateReport.linked}`;

    return NextResponse.json({
      success: true,
      summary,
      appliedActions: totalActions,
      iterations: iterationDebug.length,
      satisfied: instructionSatisfied,
      debug: { iterations: iterationDebug, goals, goalExtractionRaw: goalResult.raw, layoutPlan, layoutMapping: Object.fromEntries(layoutMapping) }
    });
  } catch (err: any) {
    // surface details for now (you can redact later)
    return NextResponse.json(
      {
        success: false,
        error: err?.message || "Unhandled error in assistant route",
        stack: process.env.NODE_ENV !== "production" ? String(err?.stack || "") : undefined,
      },
      { status: 500 }
    );
  }
}
