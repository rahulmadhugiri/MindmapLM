// SIMPLIFIED VERSION - Use this if the complex one keeps failing
// Rename to route.ts to use it

import { NextResponse } from "next/server";
import { adminDb } from "@/lib/serverFirebase";
import { embedText } from "@/lib/embeddings";
import { pineconeQuery, rankWithContext } from "@/lib/retrieval";
import { getRecentBehaviorEvents, computeFocusBias } from "@/lib/assistant/focus";
import { buildPlannerPrompt } from "@/lib/assistant/prompt";
import { pickModel } from "@/lib/assistant/router";
import { askLLM } from "@/lib/assistant/llm";
import { compilePlan, enforceCaps } from "@/lib/assistant/planCompiler";
import { simulateOnShadow } from "@/lib/assistant/simulate";
import { commitMindmap, queueReembeddings } from "@/lib/assistant/commit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

function derivePlannerCaps(prompt: string) {
  const dayMatch = prompt.match(/(\d+)\s*[-\s]*(day|days|step|steps)/i);
  const weekMatch = prompt.match(/(\d+)\s*[-\s]*(week|weeks)/i);

  let baseCreates = 5;
  if (weekMatch) {
    baseCreates = Number.parseInt(weekMatch[1], 10) * 7 + 1;
  } else if (dayMatch) {
    baseCreates = Number.parseInt(dayMatch[1], 10) + 1;
  }

  const maxCreates = Math.min(Math.max(baseCreates, 3), 12);
  const maxActions = maxCreates * 3 + 10;
  return { MAX_ACTIONS: maxActions, MAX_CREATES: maxCreates };
}

export async function POST(req: Request) {
  try {
    const { userId, mindmapId, prompt, topK = 12, turnId } = await req.json();

    if (!userId || !mindmapId || !prompt) {
      return NextResponse.json(
        { success: false, error: "Missing userId, mindmapId or prompt" },
        { status: 400 }
      );
    }

    console.log("🎯 Assistant request:", { prompt: prompt.substring(0, 50) });

    // 1) Load map
    const mapRef = adminDb.collection("users").doc(userId).collection("mindmaps").doc(mindmapId);
    const mapSnap = await mapRef.get();
    if (!mapSnap.exists) {
      return NextResponse.json({ success: false, error: "Mindmap not found" }, { status: 404 });
    }

    const mapData = mapSnap.data() || {};
    const map = {
      cards: Array.isArray(mapData.cards) ? mapData.cards : [],
      edges: Array.isArray(mapData.edges) ? mapData.edges : [],
      viewport: mapData.viewport,
      model: mapData.model
    };

    // 2) Get behavior + focus bias
    const events = await getRecentBehaviorEvents(userId, mindmapId, 10);
    const { bias, summaryLines } = computeFocusBias(map.cards, events);

    // 3) Retrieval
    const qEmb = await embedText(prompt);
    const rawHits = await pineconeQuery(qEmb, { topK, namespace: `${userId}:${mindmapId}` });
    const hits = rawHits.map((h: any) => ({
      cardId: String(h.metadata?.cardId || h.metadata?.nodeId || ""),
      text: (h.metadata?.windowText || h.metadata?.answer || h.metadata?.text || "").slice(0, 600),
      score: h.score,
    }));
    const reranked = rankWithContext(hits, { focusBias: bias });
    const contextSnippets = reranked.slice(0, 8).map(h => ({ cardId: h.cardId, text: h.text }));

    // 4) Generate plan
    const caps = derivePlannerCaps(prompt);
    const model = pickModel("layout");
    const system = "You plan and apply structured edits to a mindmap. Output fenced JSON or ACTIONS. Be concise.";
    const user = buildPlannerPrompt({
      userPrompt: prompt,
      contextSnippets,
      behaviorSummaryLines: summaryLines,
      softCaps: caps,
    });

    console.log("📝 Calling LLM with caps:", caps);
    const rawPlan = await askLLM(model, system, user);

    console.log("=".repeat(80));
    console.log("RAW LLM OUTPUT:");
    console.log(rawPlan);
    console.log("=".repeat(80));

    let plan = compilePlan(rawPlan);
    if (!plan) {
      return NextResponse.json({
        success: false,
        error: "Failed to parse plan from LLM",
        rawOutput: rawPlan.substring(0, 500)
      }, { status: 422 });
    }

    plan.turnId = String(turnId || plan.turnId || Date.now());
    plan.actions = enforceCaps(plan.actions, caps);

    console.log(`✅ Compiled ${plan.actions.length} actions`);
    console.log("First action:", JSON.stringify(plan.actions[0], null, 2));

    // 5) Simulate
    let sim = simulateOnShadow(map, plan.actions);

    // 6) One repair attempt if needed
    if (!sim.ok) {
      console.log("⚠️ Simulation failed, attempting repair...");
      const diag = (sim.errors || []).join("; ");
      const repairPrompt = `Original: ${prompt}\nErrors: ${diag}\nFix the plan. Stay within MAX_CREATES=${caps.MAX_CREATES}.`;
      const repairRaw = await askLLM(model, system, repairPrompt);
      const repairedPlan = compilePlan(repairRaw);

      if (repairedPlan) {
        repairedPlan.turnId = plan.turnId;
        repairedPlan.actions = enforceCaps(repairedPlan.actions, caps);
        const sim2 = simulateOnShadow(map, repairedPlan.actions);

        if (sim2.ok) {
          plan = repairedPlan;
          sim = sim2;
          console.log("✅ Repair successful");
        } else {
          console.log("❌ Repair failed:", sim2.errors);
        }
      }
    }

    if (!sim.ok) {
      return NextResponse.json({
        success: false,
        error: "Simulation failed",
        errors: sim.errors
      }, { status: 422 });
    }

    // 7) Commit
    await commitMindmap(userId, mindmapId, sim.next);
    await queueReembeddings(userId, mindmapId, sim.touchedCardIds);

    const summary = `created:${sim.report.created} edited:${sim.report.edited} moved:${sim.report.moved} linked:${sim.report.linked}`;
    console.log("🎉 Success:", summary);

    return NextResponse.json({
      success: true,
      summary,
      appliedActions: plan.actions.length,
      report: sim.report
    });

  } catch (err: any) {
    console.error("❌ Assistant error:", err);
    return NextResponse.json({
      success: false,
      error: err?.message || "Internal error",
      stack: process.env.NODE_ENV !== "production" ? String(err?.stack || "") : undefined,
    }, { status: 500 });
  }
}
