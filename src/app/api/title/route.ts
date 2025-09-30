import { NextRequest, NextResponse } from "next/server";
import { callLLM } from "@/lib/llm";

export async function POST(req: NextRequest) {
  try {
    const { seed = "", context = [], maxWords = 5, model = "gpt-5" } = await req.json();

    const ctx = Array.isArray(context) ? context.filter(Boolean).slice(0, 8).join("\n\n") : "";
    const sys =
      `You name mind maps.\n` +
      `Rules: 2-${maxWords} words. No punctuation. No quotes. Title case. Be specific, not generic.`;

    const user =
      `Seed:\n${seed}\n\n` +
      (ctx ? `Context snippets:\n${ctx}\n\n` : ``) +
      `Return ONLY the title.`;

    const prompt = `${sys}\n---\n${user}`;
    const raw = await callLLM(model, prompt);

    // sanitize: keep 2–5 words, strip punctuation/quotes
    const cleaned = (raw || "")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .split(/\s+/)
      .slice(0, Math.max(2, Math.min(maxWords, 5)))
      .join(" ");

    return NextResponse.json({ title: cleaned || "Mindmap" });
  } catch (e: any) {
    console.error("Title generation error:", e);
    return NextResponse.json({ error: e?.message || "failed" }, { status: 500 });
  }
}
