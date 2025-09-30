#!/usr/bin/env node
/**
 * Verify that graph (Node2Vec) is influencing your hybrid embeddings.
 *
 * Usage:
 *   node scripts/verify-graph.js --user <USER_ID> --mindmap <MINDMAP_ID> [--alpha 0.3] [--topk 5]
 *
 * Env:
 *   FIREBASE_SERVICE_ACCOUNT_KEY = JSON string of the Firebase admin service account
 *
 * What it prints:
 *   - Node/edge counts, connectivity
 *   - Avg cosine similarities:
 *        * connected pairs vs. unconnected pairs
 *        * text-only (alpha=0) vs. hybrid (alpha=alphaArg)
 *   - Lift for connected pairs and neighbor swap rate
 *   - A small sample of top-3 neighbors before/after
 */
require("dotenv").config();

const path = require("path");
const { spawn } = require("child_process");

const PY_EXEC = process.env.PYTHON_EXEC || "python3";

// -------- args --------
const args = require("minimist")(process.argv.slice(2));
const USER_ID = args.user || args.u;
const MINDMAP_ID = args.mindmap || args.m;
const GRAPH_ALPHA = typeof args.alpha === "number" ? args.alpha : 0.3;
const TOPK = typeof args.topk === "number" ? Math.max(1, args.topk) : 5;

if (!USER_ID || !MINDMAP_ID) {
  console.error("Usage: node scripts/verify-graph.js --user <USER_ID> --mindmap <MINDMAP_ID> [--alpha 0.3] [--topk 5]");
  process.exit(1);
}

// -------- firebase admin --------
const admin = require("firebase-admin");

function loadServiceAccount() {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
    if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT_KEY missing");
    let svc = JSON.parse(raw.startsWith("'") || raw.startsWith('"') ? raw.slice(1, -1) : raw);
    if (typeof svc.private_key === "string") {
      svc.private_key = svc.private_key.replace(/\\n/g, "\n");
    }
    return svc;
  }

  
if (!admin.apps.length) {
  const svc = loadServiceAccount();
  admin.initializeApp({
    credential: admin.credential.cert(svc),
  });
}
const adminDb = admin.firestore();

// -------- helpers --------
function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return null;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return null;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

// tile a short vector to target length
function tileToDim(vec, target) {
  if (!Array.isArray(vec) || vec.length === 0) return null;
  const out = new Array(target);
  for (let i = 0; i < target; i++) {
    out[i] = vec[i % vec.length];
  }
  return out;
}

// compute hybrid = (1-alpha)*text + alpha*graph_tiled
function makeHybrid(textVec, graphVec64, alpha) {
  if (Array.isArray(textVec)) {
    if (Array.isArray(graphVec64) && graphVec64.length > 0) {
      const tiled = tileToDim(graphVec64, textVec.length);
      const out = new Array(textVec.length);
      for (let i = 0; i < textVec.length; i++) {
        out[i] = (1 - alpha) * textVec[i] + alpha * tiled[i];
      }
      return out;
    }
    return textVec.slice(); // text-only
  }
  // No text embedding? Fall back to graph (tiled to 1536 if needed)
  if (Array.isArray(graphVec64)) {
    // If no text length known, default to 1536
    return tileToDim(graphVec64, 1536);
  }
  return null;
}

function topKNeighbors(embeds, id, k) {
  const v = embeds[id];
  if (!v) return [];
  const scores = [];
  for (const [otherId, vec] of Object.entries(embeds)) {
    if (otherId === id) continue;
    const sim = cosine(v, vec);
    if (sim !== null) scores.push([otherId, sim]);
  }
  scores.sort((a, b) => b[1] - a[1]);
  return scores.slice(0, k);
}

function uniqPairs(arr) {
  const seen = new Set();
  const out = [];
  for (const [a, b] of arr) {
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push([a, b]);
    }
  }
  return out;
}

// -------- main flow --------
(async function main() {
  // 1) Load mindmap
  const docRef = adminDb
    .collection("users")
    .doc(USER_ID)
    .collection("mindmaps")
    .doc(MINDMAP_ID);

  const snap = await docRef.get();
  if (!snap.exists) {
    console.error("Mindmap not found.");
    process.exit(1);
  }
  const mm = { id: snap.id, ...(snap.data() || {}) };

  const cards = Array.isArray(mm.cards) ? mm.cards : [];
  const edgesRaw = Array.isArray(mm.edges) ? mm.edges : [];

  // Build edges as pairs [from, to]
  const edgesPairs = [];
  for (const e of edgesRaw) {
    if (!e) continue;
    const f = e.from ?? e[0];
    const t = e.to ?? e[1];
    if (f != null && t != null) {
      edgesPairs.push([String(f), String(t)]);
    }
  }

  // 2) Ask Python for graph embeddings (64-d) via your existing processor
  const payload = {
    mindmaps: [
      {
        mindmap_id: MINDMAP_ID,
        cards: cards.map((c) => ({
          id: String(c.id),
          parent: c.parent ?? null,
          text_embedding: Array.isArray(c.text_embedding) ? c.text_embedding : null,
        })),
        edges: edgesPairs,
      },
    ],
  };

  const py = spawn(PY_EXEC, [path.join("python", "node2vec_processor.py")], {
    stdio: ["pipe", "pipe", "pipe"],
  });


  

  const pyOut = [];
  const pyErr = [];

  py.stdout.on("data", (d) => pyOut.push(d));
  py.stderr.on("data", (d) => pyErr.push(d));

  py.stdin.write(JSON.stringify(payload));
  py.stdin.end();

  const code = await new Promise((res) => py.on("close", res));

  if (code !== 0) {
    console.error("Python failed:", Buffer.concat(pyErr).toString());
    process.exit(1);
  }

  const pyJson = JSON.parse(Buffer.concat(pyOut).toString());
  const result = pyJson?.results?.[0];
  if (!result || !result.embeddings) {
    console.error("Malformed Python output.");
    process.exit(1);
  }

  const graphStats = result.graph_stats || { nodes: 0, edges: 0, is_connected: true };
  const graphById = {};
  for (const [cid, entry] of Object.entries(result.embeddings)) {
    graphById[cid] = Array.isArray(entry.graph_embedding) ? entry.graph_embedding : null;
  }

  // 3) Build embedding spaces for alpha=0.0 (text-only) and alpha=GRAPH_ALPHA
  // text dim: try first non-null text embedding to infer length (default to 1536)
  const firstText = cards.find((c) => Array.isArray(c.text_embedding));
  const TEXT_DIM = firstText ? firstText.text_embedding.length : 1536;

  const ids = cards.map((c) => String(c.id));
  const textOnly = {};
  const hybrid = {};
  for (const c of cards) {
    const id = String(c.id);
    const textVec = Array.isArray(c.text_embedding) ? c.text_embedding : null;
    const graphVec = graphById[id] || null;

    // alpha 0.0
    textOnly[id] = makeHybrid(textVec, graphVec, 0.0);

    // alpha ARG (default 0.3)
    hybrid[id] = makeHybrid(textVec, graphVec, GRAPH_ALPHA);
  }

  // 4) Build connected & unconnected pairs for evaluation
  const edgeSet = new Set(edgesPairs.map(([a, b]) => (a < b ? `${a}|${b}` : `${b}|${a}`)));
  const connectedPairs = uniqPairs(
    edgesPairs.map(([a, b]) => [String(a), String(b)])
  );

  const allIds = ids.slice();
  const unconnectedPairs = [];
  // sample up to same count of random non-edges
  const targetNeg = Math.min(connectedPairs.length, Math.max(1, connectedPairs.length));
  const triesMax = targetNeg * 20;
  let tries = 0;
  while (unconnectedPairs.length < targetNeg && tries < triesMax) {
    tries++;
    const a = allIds[Math.floor(Math.random() * allIds.length)];
    const b = allIds[Math.floor(Math.random() * allIds.length)];
    if (!a || !b || a === b) continue;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (edgeSet.has(key)) continue; // skip true edges
    unconnectedPairs.push([a, b]);
  }

  function avgCos(pairs, space) {
    const vals = [];
    for (const [a, b] of pairs) {
      const va = space[a], vb = space[b];
      const s = cosine(va, vb);
      if (s !== null) vals.push(s);
    }
    const m =
      vals.length > 0 ? vals.reduce((x, y) => x + y, 0) / vals.length : null;
    return { mean: m, count: vals.length };
  }

  const connectedText = avgCos(connectedPairs, textOnly);
  const connectedHybrid = avgCos(connectedPairs, hybrid);
  const unconnText = avgCos(unconnectedPairs, textOnly);
  const unconnHybrid = avgCos(unconnectedPairs, hybrid);

  // 5) Neighbor swap rate
  function neighborSwapRate(spaceA, spaceB, k) {
    let total = 0;
    let swappedToGraphNeighbors = 0;

    const graphNeighbors = {};
    for (const [a, b] of connectedPairs) {
      if (!graphNeighbors[a]) graphNeighbors[a] = new Set();
      if (!graphNeighbors[b]) graphNeighbors[b] = new Set();
      graphNeighbors[a].add(b);
      graphNeighbors[b].add(a);
    }

    for (const id of ids) {
      const topA = topKNeighbors(spaceA, id, k).map((x) => x[0]);
      const topB = topKNeighbors(spaceB, id, k).map((x) => x[0]);
      if (topA.length === 0 || topB.length === 0) continue;
      total++;

      // how many in B are graph neighbors but were NOT in A
      const aSet = new Set(topA);
      const gn = graphNeighbors[id] || new Set();
      let gained = 0;
      for (const nid of topB) {
        if (!aSet.has(nid) && gn.has(nid)) gained++;
      }
      swappedToGraphNeighbors += gained / k;
    }

    return total > 0 ? swappedToGraphNeighbors / total : 0;
  }

  const swapRate = neighborSwapRate(textOnly, hybrid, TOPK);

  // 6) Sample neighbor listings for a few nodes
  const sampleIds = ids.slice(0, Math.min(3, ids.length));
  const samples = sampleIds.map((sid) => ({
    id: sid,
    text_only_top3: topKNeighbors(textOnly, sid, 3),
    hybrid_top3: topKNeighbors(hybrid, sid, 3),
  }));

  // 7) Print report
  const report = {
    meta: {
      userId: USER_ID,
      mindmapId: MINDMAP_ID,
      alpha: GRAPH_ALPHA,
      topk: TOPK,
    },
    graph_stats: graphStats,
    similarity: {
      connected: {
        text_only: connectedText,
        hybrid: connectedHybrid,
        delta: (connectedHybrid.mean ?? null) !== null && (connectedText.mean ?? null) !== null
          ? connectedHybrid.mean - connectedText.mean
          : null,
      },
      unconnected: {
        text_only: unconnText,
        hybrid: unconnHybrid,
        delta: (unconnHybrid.mean ?? null) !== null && (unconnText.mean ?? null) !== null
          ? unconnHybrid.mean - unconnText.mean
          : null,
      },
    },
    neighbor_swap_rate: swapRate, // proportion of new graph neighbors entering top-k
    samples,
  };

  // Nicely formatted console output
  function fmt(n) { return n === null || Number.isNaN(n) ? "n/a" : n.toFixed(4); }
  console.log("\n==== Graph Verification Report ====");
  console.log(`Mindmap: ${MINDMAP_ID} • Nodes: ${graphStats.nodes} • Edges: ${graphStats.edges} • Connected: ${graphStats.is_connected}`);
  console.log(`Alpha(hybrid weight): ${GRAPH_ALPHA} • TopK: ${TOPK}`);
  console.log("\nAvg Cosine Similarity");
  console.log(`  Connected   – text-only: ${fmt(connectedText.mean)}  | hybrid: ${fmt(connectedHybrid.mean)}  | Δ: ${fmt(report.similarity.connected.delta)}`);
  console.log(`  Unconnected – text-only: ${fmt(unconnText.mean)}  | hybrid: ${fmt(unconnHybrid.mean)}  | Δ: ${fmt(report.similarity.unconnected.delta)}`);
  console.log(`\nNeighbor swap rate (→ new graph neighbors in top-${TOPK}): ${fmt(swapRate)}`);
  console.log("\nSamples (top-3 neighbors: id, cosine)");
  for (const s of samples) {
    console.log(`- Node ${s.id}`);
    const a = s.text_only_top3.map(([id, sc]) => `${id} (${fmt(sc)})`).join(", ");
    const b = s.hybrid_top3.map(([id, sc]) => `${id} (${fmt(sc)})`).join(", ");
    console.log(`  text-only: ${a}`);
    console.log(`  hybrid   : ${b}`);
  }
  console.log("\n--- JSON (paste this back here) ---");
  console.log(JSON.stringify(report, null, 2));
  console.log("==================================\n");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
