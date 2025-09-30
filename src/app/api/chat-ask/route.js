// app/api/chat-ask/route.js
import { NextResponse } from "next/server";
import { embedText } from "@/lib/embeddings";
import { queryPinecone, rankLocal } from "@/lib/retrieval";
import { packForTokens, buildFinalPrompt } from "@/lib/pack";
import { callLLM } from "@/lib/llm";

/**
 * Body: { query, userId, mindmapId, knownNodes? }
 * Returns: { answer, sources: [{ nodeId, score, snippet }] }
 */
export async function POST(req) {
  try {
    const { query, userId, mindmapId, knownNodes = [], model = "gpt-5" } = await req.json();
    if (!query?.trim()) {
      return NextResponse.json({ error: "Query is required" }, { status: 400 });
    }

    // 1) embed query
    const qVec = await embedText(query);

    // 2) retrieve context (prefer Pinecone w/ strict filter; fallback to local)
    const usePinecone = process.env.USE_PINECONE === "true";
    let ranked = [];
    if (usePinecone && process.env.PINECONE_API_KEY && process.env.PINECONE_INDEX_URL) {
      const filter = { userId, mindmapId };
      const matches = await queryPinecone(qVec, 8, filter); // includeMetadata: true in your helper
      if (matches.length === 0 && knownNodes.length > 0) {
        ranked = await rankLocal(qVec, knownNodes);
      } else {
        ranked = matches.map(m => ({
          id: m.id,
          text: m?.metadata?.snippet || "",
          score: m.score,
          nodeId: m?.metadata?.nodeId,
        }));
      }
    } else {
      ranked = await rankLocal(qVec, knownNodes);
    }

    // 3) pack and answer
    const { context } = packForTokens(
      ranked.map(r => ({ id: String(r.nodeId || r.id), text: r.text, score: r.score })),
      { maxTokens: 4000, minScore: 0.2, perItemTokenCap: 450 }
    );

    const finalPrompt = buildFinalPrompt(context, query);
    const answer = await callLLM(model, finalPrompt);

    // choose a primary source (first ranked item that has a nodeId OR fall back)
    const top = ranked.find(r => r?.nodeId) || ranked[0];
    const sources = ranked
      .filter(r => r?.nodeId)
      .slice(0, 3)
      .map(r => ({ nodeId: String(r.nodeId), score: r.score, snippet: r.text?.slice(0, 512) || "" }));

    return NextResponse.json({
      answer,
      sources,
      primaryNodeId: top?.nodeId ? String(top.nodeId) : (top ? String(top.id) : null),
    });
  } catch (e) {
    console.error("chat-ask error:", e);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
