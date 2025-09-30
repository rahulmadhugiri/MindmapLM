/**
 * Smart markdown merging utility for mindmap cards
 * - Primary: Uses LLM to intelligently merge content for natural, coherent output
 * - Fallback: Rule-based merging with fuzzy header matching and deduplication
 * - Always produces clean, integrated content that looks like a single-authored piece
 */

import { callLLM } from "./llm";

type Section = { title: string; level: number; body: string[] };

const STOP = new Set([
  "in","for","with","and","or","of","the","a","an","to","on","at","by","about","vs","versus","&",
]);

/** lightly normalize full strings for comparisons */
const norm = (s: string) =>
  s.toLowerCase().replace(/\s+/g, " ").replace(/[^\p{L}\p{N}\s]/gu, "").trim();

/** get "base" title tokens (drop parentheses, locations, after-colon qualifiers, stopwords) */
function baseTitleTokens(s: string): string[] {
  if (!s) return [];
  const t = s
    .replace(/\([^)]*\)/g, "")     // remove (...) qualifiers
    .replace(/:.+$/g, "")          // remove after-colon
    .replace(/\bin\s+[A-Z][A-Za-z]+\b/g, "") // remove "in Hawaii" style
    .toLowerCase();
  return t.split(/\W+/).filter(w => w && !STOP.has(w));
}

/** Jaccard similarity over base title tokens */
function titleSim(a: string, b: string): number {
  const A = new Set(baseTitleTokens(a));
  const B = new Set(baseTitleTokens(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

function titlesRoughlySame(a: string, b: string): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const sa = baseTitleTokens(a).join(" ");
  const sb = baseTitleTokens(b).join(" ");
  if (!sa || !sb) return false;
  // containment or decent overlap
  if (sa.includes(sb) || sb.includes(sa)) return true;
  return titleSim(a, b) >= 0.5;
}

function isHeading(line: string) {
  return /^(#{1,6})\s+/.test(line);
}
function parseHeading(line: string): { level: number; title: string } | null {
  const m = line.match(/^(#{1,6})\s+(.*)$/);
  if (!m) return null;
  return { level: m[1].length, title: (m[2] || "").trim() };
}

// --- add near the top of mergeMarkdownSmart.ts ---

// Treat lines like "1. Foo:" or "2) Foo:" as headings (level 2)
const NUM_HEAD_RE = /^\s*\d+[\.\)]\s+(.+?)\s*:?\s*$/;

// Treat lines like "**Foo:**" (bold label ending with colon) as headings (level 3)
const BOLD_HEAD_RE = /^\s*\*\*(.+?)\*\*\s*:?\s*$/;

// Returns a virtual heading object if the line is a "numbered" or "bold label" heading
function parsePseudoHeading(line: string): { level: number; title: string } | null {
  const mNum = line.match(NUM_HEAD_RE);
  if (mNum) return { level: 2, title: (mNum[1] || "").trim() };

  const mBold = line.match(BOLD_HEAD_RE);
  if (mBold) return { level: 3, title: (mBold[1] || "").trim() };

  return null;
}

function isAtxHeading(line: string) { return /^(#{1,6})\s+/.test(line); }
function parseAtxHeading(line: string): { level: number; title: string } | null {
  const m = line.match(/^(#{1,6})\s+(.*)$/);
  if (!m) return null;
  return { level: m[1].length, title: (m[2] || "").trim() };
}

function splitIntoSections(md: string): Section[] {
  const lines = (md || "").split(/\r?\n/);
  const out: Section[] = [];
  let cur: Section | null = null;

  for (const raw of lines) {
    const line = raw; // keep original spacing

    // 1) True ATX heading: "# ..."
    if (isAtxHeading(line)) {
      if (cur) out.push(cur);
      const h = parseAtxHeading(line)!;
      cur = { title: h.title, level: h.level, body: [] };
      continue;
    }

    // 2) Pseudo heading: "1. Title:" OR "**Title:**"
    const ph = parsePseudoHeading(line);
    if (ph) {
      if (cur) out.push(cur);
      cur = { title: ph.title, level: ph.level, body: [] };
      continue;
    }

    // 3) Body content
    if (!cur) cur = { title: "", level: 0, body: [] };
    cur.body.push(line);
  }

  if (cur) out.push(cur);
  return out;
}

function isBullet(l: string) {
  return /^\s*[-*+]\s+/.test(l) || /^\s*\d+\.\s+/.test(l);
}
function asBullet(line: string): string {
  // convert ordered/mixed to dash bullets for consistency
  return `- ${line.replace(/^\s*[-*+]\s+/, "").replace(/^\s*\d+\.\s+/, "").trim()}`;
}
function cleanLine(l: string) {
  return l.replace(/^\s*[-*+]\s+/, "").replace(/^\s*\d+\.\s+/, "").trim();
}

/** Jaccard similarity of content tokens (cheap near-duplicate check) */
function similarLine(a: string, b: string, t = 0.85) {
  const A = new Set(cleanLine(a).toLowerCase().split(/\W+/).filter(Boolean));
  const B = new Set(cleanLine(b).toLowerCase().split(/\W+/).filter(Boolean));
  if (!A.size && !B.size) return true;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  const jac = inter / (A.size + B.size - inter || 1);
  return jac >= t;
}

function mergeBodies(a: string[], b: string[]): string[] {
  const allLines = [...a, ...b].filter(l => l.trim());
  if (!allLines.length) return [];


  // Collect unique content items (bullets, paragraphs)
  const items: string[] = [];
  const seen = new Set<string>();

  // Helper to add unique items while preserving order preference (newer content first when similar)
  const addUnique = (line: string, isFromB = false) => {
    if (!line.trim()) return;
    
    const cleaned = cleanLine(line).toLowerCase();
    if (seen.has(cleaned)) return;
    
    // Check if this conflicts with existing items
    const conflictIdx = items.findIndex(existing => similarLine(existing, line));
    if (conflictIdx >= 0) {
      // Replace with newer content if from B (newer answer)
      if (isFromB) {
        items[conflictIdx] = line;
      }
      return;
    }
    
    items.push(line);
    seen.add(cleaned);
  };

  // First pass: add unique items from both sources, preferring newer (B) content
  for (const line of a) addUnique(line, false);
  for (const line of b) addUnique(line, true);

  // Determine output format based on content type
  const bulletCount = items.filter(isBullet).length;
  const bulletShare = items.length ? bulletCount / items.length : 0;

  let result: string[];

  if (bulletShare > 0.7) {
    // Mostly bullets - normalize to clean bullet list
    result = items
      .filter(l => l.trim())
      .map(l => isBullet(l) ? asBullet(l) : `- ${cleanLine(l)}`);
  } else if (bulletShare > 0.3) {
    // Mixed content - group bullets together, then paragraphs
    const bullets = items.filter(isBullet).map(asBullet);
    const paragraphs = items.filter(l => !isBullet(l) && l.trim());
    
    result = [];
    if (bullets.length) {
      result.push(...bullets);
      if (paragraphs.length) result.push(""); // blank line between bullets and paragraphs
    }
    if (paragraphs.length) result.push(...paragraphs);
  } else {
    // Mostly paragraphs - keep as clean prose
    result = items.filter(l => l.trim());
  }

  // Clean up spacing
  const final: string[] = [];
  for (let i = 0; i < result.length; i++) {
    const line = result[i];
    const prevLine = final[final.length - 1];
    
    // Add spacing between different content types
    if (line.trim() && prevLine && prevLine.trim()) {
      const prevIsBullet = isBullet(prevLine);
      const currIsBullet = isBullet(line);
      if (prevIsBullet !== currIsBullet) {
        final.push(""); // blank line between bullets and paragraphs
      }
    }
    
    final.push(line);
  }

  return final;
}

/** stringify merged sections with clean blank lines between */
function sectionsToMarkdown(secs: Section[]): string {
  const out: string[] = [];
  let subtitleCounter = 1;
  
  for (const s of secs) {
    if (s.title) {
      const level = s.level || 1;
      if (level === 1) {
        // Main heading - keep as # format
        out.push(`# ${s.title}`);
      } else {
        // Subtitle - always use numbered format: "1. Title"
        out.push(`${subtitleCounter}. ${s.title}`);
        subtitleCounter++;
      }
    }
    
    // ensure single blank line after heading if body starts non-blank
    const body = s.body.slice();
    if (body.length && body[0].trim() && out.length && out[out.length - 1].trim()) {
      out.push("");
    }
    for (const line of body) out.push(line);
    if (out.length && out[out.length - 1].trim()) out.push(""); // blank line between sections
  }
  // trim trailing blanks
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out.join("\n");
}

/**
 * LLM-based content merging - produces natural, coherent rewrites
 */
async function mergeWithLLM(oldContent: string, newContent: string): Promise<string> {
  const prompt = `You are updating a mindmap card with new information. Your task is to merge two pieces of content into a single, cohesive, well-structured answer that looks like it was written as one piece.

IMPORTANT REQUIREMENTS:
- Integrate the information naturally - do NOT just append new content to old
- Use numbered subtitles (1. Title, 2. Title) instead of markdown headers (##)
- Preserve important details from both versions
- Resolve any contradictions by favoring the newer information
- Remove redundant information
- Organize content logically with clean bullet points under each subtitle
- The result should look like a single, coherent piece of writing

EXISTING CONTENT:
${oldContent}

NEW CONTENT:
${newContent}

Provide the merged content that integrates both pieces naturally:`;

  try {
    const result = await callLLM("gpt-4o-mini", prompt);
    return result.trim();
  } catch (error) {
    console.error("LLM merge failed:", error);
    throw error;
  }
}

/**
 * Rule-based fallback merging using text analysis
 */
function mergeWithRules(oldAns: string, newAns: string): string {
  const oldClean = (oldAns || "").trim();
  const neuClean = (newAns || "").trim();
  if (!oldClean) return neuClean;
  if (!neuClean) return oldClean;

  const A = splitIntoSections(oldClean);
  const B = splitIntoSections(neuClean);

  // build candidate list from B to allow one-to-one matches
  type BRec = { idx: number; s: Section };
  const Blist: BRec[] = B.map((s, idx) => ({ idx, s }));
  const usedB = new Set<number>();

  const merged: Section[] = [];

  // merge in A's order using fuzzy header + level±1 tolerance
  for (const sA of A) {
    let best: BRec | null = null;
    let bestScore = -1;

    for (const rec of Blist) {
      if (usedB.has(rec.idx)) continue;
      const levelOK =
        (sA.level || 1) === (rec.s.level || 1) ||
        Math.abs((sA.level || 1) - (rec.s.level || 1)) <= 1;

      const sameish = titlesRoughlySame(sA.title, rec.s.title);
      const sim = sameish ? titleSim(sA.title, rec.s.title) : 0;

      // prefer header similarity first, then allow exact title norm fallback
      if (levelOK && sim > bestScore) {
        bestScore = sim;
        best = rec;
      }
    }

    if (best && bestScore >= 0.5) {
      merged.push({
        title: sA.title || best.s.title,
        level: Math.min(sA.level || 1, best.s.level || 1),
        body: mergeBodies(sA.body, best.s.body),
      });
      usedB.add(best.idx);
    } else {
      merged.push(sA);
    }
  }

  // append any remaining B sections not matched
  for (const rec of Blist) {
    if (usedB.has(rec.idx)) continue;
    merged.push(rec.s);
  }

  // light post-pass: collapse duplicate adjacent headings (rare)
  const cleaned: Section[] = [];
  for (const s of merged) {
    const prev = cleaned[cleaned.length - 1];
    if (
      prev &&
      prev.level === s.level &&
      titlesRoughlySame(prev.title, s.title)
    ) {
      prev.body = mergeBodies(prev.body, s.body);
    } else {
      cleaned.push(s);
    }
  }

  return sectionsToMarkdown(cleaned);
}

/**
 * Main export: Smart merge using LLM with rule-based fallback
 */
export async function mergeMarkdownSmart(oldAns: string, newAns: string): Promise<string> {
  const oldClean = (oldAns || "").trim();
  const newClean = (newAns || "").trim();
  
  if (!oldClean) return newClean;
  if (!newClean) return oldClean;

  // Try LLM-based merging first
  try {
    console.log("🤖 Using LLM to merge content...");
    const llmResult = await mergeWithLLM(oldClean, newClean);
    if (llmResult && llmResult.trim()) {
      return llmResult;
    }
  } catch (error) {
    console.warn("LLM merge failed, falling back to rule-based merge:", error);
  }

  // Fallback to rule-based merging
  console.log("📝 Using rule-based merge as fallback...");
  return mergeWithRules(oldClean, newClean);
}

/**
 * Synchronous version for when LLM calls aren't feasible
 */
export function mergeMarkdownSmartSync(oldAns: string, newAns: string): string {
  return mergeWithRules(oldAns, newAns);
}
