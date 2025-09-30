// app/api/orchestrate/route.js
import { NextResponse } from "next/server";
import { embedText } from "@/lib/embeddings";
import { rankLocal, queryPinecone } from "@/lib/retrieval";
import { callLLM } from "@/lib/llm";

const SYSTEM_PROMPT = `

`;

function summarizeMapQuick(title, nodes) {
  const head = (title || "Untitled map").slice(0, 80);
  const sec = nodes.slice(0, 5).map(n => `- ${String(n.text||"").split("\n")[0].slice(0, 90)}`).join("\n");
  return `${head}\n${sec}`;
}

export async function POST(req) {
  try {
    const { userQuery, userId, mindmapId, nodes = [], model = "gpt-5", behavior_summary = "" } = await req.json();
    if (!userQuery?.trim()) return NextResponse.json({ error: "userQuery required" }, { status: 400 });

    const knownNodes = nodes
      .map(c => ({ id: String(c.id), title: c.title, text: ((c.text||"") + (c.answer? `\n${c.answer}`:"")).trim() }))
      .filter(n => n.text.length > 0);

    // Retrieval (no fragments yet): Pinecone if configured → else local rank
    const qVec = await embedText(userQuery);
    let ranked = [];
    const usePinecone = process.env.USE_PINECONE === "true" && process.env.PINECONE_API_KEY && process.env.PINECONE_INDEX_URL;
    if (usePinecone) {
      const matches = await queryPinecone(qVec, 8, { userId, mindmapId });
      ranked = matches.map(m => ({ id: m?.metadata?.nodeId || m.id, text: m?.metadata?.snippet || "", score: m.score }));
    }
    if (!ranked.length && knownNodes.length) {
      const local = await rankLocal(qVec, knownNodes.map(n => ({ id: n.id, text: n.text })));
      ranked = local.map(r => ({ id: r.id, text: r.text, score: r.score }));
    }

    const payload = {
      map_summary: summarizeMapQuick("", knownNodes),
      nodes: knownNodes,
      behavior_summary: behavior_summary || "no behavior summary provided",
      user_query: userQuery
    };

    const prompt = `${SYSTEM_PROMPT}\n\nMAP STATE:\n${JSON.stringify(payload, null, 2)}\n\nNow produce the JSON ops per the schema.`;
    const raw = await callLLM(model, prompt, { response_format: "json" });
    const jsonStr = String(raw).trim().replace(/^```(?:json)?/i, "").replace(/```$/, "");
    const ops = JSON.parse(jsonStr);

    return NextResponse.json({ ops });
  } catch (e) {
    console.error("orchestrate error:", e);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
