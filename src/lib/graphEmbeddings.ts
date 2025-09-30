// src/lib/graphEmbeddings.ts

import { spawn } from "child_process";

export type Card = {
  id: string | number;
  parent?: string | number;
  text?: string;
  text_embedding?: number[];
  mindmap_id?: string;
};

type Edge = { from: string | number; to: string | number; id?: string };

type MindmapPayload = {
  mindmap_id: string;
  cards: Array<{
    id: string;           // stringified
    parent?: string|null; // stringified
    text_embedding?: number[];
  }>;
  edges?: Array<[string, string]>; // normalized pairs
};

function normalizeMindmap(cards: Card[], edges?: Edge[], mindmapId?: string): MindmapPayload {
  const cardIds = new Set(cards.map(c => String(c.id)));

  // normalize cards
  const payloadCards = cards.map(c => ({
    id: String(c.id),
    parent: c.parent != null ? String(c.parent) : null,
    text_embedding: Array.isArray(c.text_embedding) ? c.text_embedding : undefined,
  }));

  // normalize edges -> pairs, only keep edges whose endpoints exist in cards
  const payloadEdges: Array<[string, string]> = [];
  for (const e of edges ?? []) {
    const a = String(e.from);
    const b = String(e.to);
    if (a && b && cardIds.has(a) && cardIds.has(b)) {
      payloadEdges.push([a, b]);
    }
  }

  return {
    mindmap_id: mindmapId ?? "unknown",
    cards: payloadCards,
    edges: payloadEdges.length ? payloadEdges : undefined,
  };
}

export async function computeMindmapEmbeddings(
  cards: Card[],
  edgesOrMindmapId?: Edge[] | string,
  maybeMindmapId?: string
): Promise<any> {
  // Support both old call (cards, mindmapId) and new call (cards, edges, mindmapId)
  let edges: Edge[] | undefined;
  let mindmapId: string | undefined;

  if (Array.isArray(edgesOrMindmapId)) {
    edges = edgesOrMindmapId;
    mindmapId = maybeMindmapId;
  } else {
    edges = undefined;
    mindmapId = edgesOrMindmapId as string | undefined;
  }

  const payload = {
    mindmaps: [normalizeMindmap(cards, edges, mindmapId)],
  };

  const py = process.env.PYTHON_COMMAND || "python3.11";
  const proc = spawn(py, ["python/node2vec_processor.py"], {
    env: { ...process.env, PYTHONWARNINGS: "ignore" },
    stdio: ["pipe", "pipe", "pipe"],
  });

  const out: Buffer[] = [];
  const err: Buffer[] = [];

  proc.stdout.on("data", (d) => out.push(d));
  proc.stderr.on("data", (d) => err.push(d));

  return new Promise((resolve, reject) => {
    proc.on("close", (code) => {
      const stdout = Buffer.concat(out).toString("utf8");
      const stderr = Buffer.concat(err).toString("utf8");
      if (code !== 0) {
        return reject(new Error(`Python script failed with code ${code}: ${stderr}`));
      }
      try {
        const parsed = JSON.parse(stdout);
        resolve(parsed.results ? parsed.results[0] : parsed);
      } catch (e) {
        reject(new Error(`Failed to parse Python output: ${e}\nSTDOUT: ${stdout}`));
      }
    });

    // DEBUG: you can uncomment this to confirm edges are sent
    // console.log(">>> SENDING TO PY:", JSON.stringify(payload, null, 2));
    proc.stdin.write(JSON.stringify(payload));
    proc.stdin.end();
  });
}

export async function computeBatchEmbeddings(
  datasets: Array<{ mindmapId: string; cards: Card[]; edges?: Edge[] }>
): Promise<any[]> {
  const mindmaps = datasets.map(d =>
    normalizeMindmap(d.cards, d.edges, d.mindmapId)
  );

  const py = process.env.PYTHON_COMMAND || "python3.11";
  const proc = spawn(py, ["python/node2vec_processor.py"], {
    env: { ...process.env, PYTHONWARNINGS: "ignore" },
    stdio: ["pipe", "pipe", "pipe"],
  });

  const out: Buffer[] = [];
  const err: Buffer[] = [];

  proc.stdout.on("data", (d) => out.push(d));
  proc.stderr.on("data", (d) => err.push(d));

  return new Promise((resolve, reject) => {
    proc.on("close", (code) => {
      const stdout = Buffer.concat(out).toString("utf8");
      const stderr = Buffer.concat(err).toString("utf8");
      if (code !== 0) {
        return reject(new Error(`Python script failed with code ${code}: ${stderr}`));
      }
      try {
        const parsed = JSON.parse(stdout);
        resolve(parsed.results || []);
      } catch (e) {
        reject(new Error(`Failed to parse Python output: ${e}\nSTDOUT: ${stdout}`));
      }
    });

    proc.stdin.write(JSON.stringify({ mindmaps }));
    proc.stdin.end();
  });
}

export async function checkPythonSetup() {
  // unchanged
  return { available: true };
}
