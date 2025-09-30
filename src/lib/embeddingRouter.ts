// src/lib/embeddingRouter.ts
/**
 * Embedding-based content routing + graph ops (single file)
 * Exports: routeAnswer, applyOperation, prepareForFirestore, types
 */

import { embedText1536 } from "./embeddings";
import { mergeMarkdownSmart } from "./mergeMarkdownSmart";

/** ---------- Types ---------- */
export type Card = {
  id: number | string;
  text?: string;
  answer?: string;
  parent?: string | number;
  x?: number; y?: number; w?: number; h?: number;
  homeX?: number; homeY?: number; // home position for collapse snap-back
  model?: string; loading?: boolean; isNew?: boolean;
  replacing?: boolean;  // transient flag for wipe animation
  createdAt?: Date;
};

export type Edge = {
  id: string;
  from: string | number;
  to: string | number;
  fromSide?: "left" | "right" | "top" | "bottom";
  toSide?: "left" | "right" | "top" | "bottom";
};

export type RoutingOperation =
  | { op: "update"; targetId: string | number }
  | { op: "create_child"; parentId: string | number }
  | { op: "sibling_and_link"; siblingOf: string | number; linkTo: string | number }
  | { op: "create_root" };

export type ScoredCard = {
  card: Card;
  simQ: number;
  simAns: number;
  hasBody: boolean;
};

export type RouteCtx = {
  focusedCardId?: string | number | null;
  activeEditCardId?: string | number | null;
};

/** ---------- Tunable knobs ---------- */
const ROUTING = {
  thresholds: {
    updateStrong: 0.78,
    updateLikelyAns: 0.65,
    updateLikelyQ: 0.30,
    childAnsLow: 0.45,
    childAnsHigh: 0.65,
    childQ: 0.35,
    siblingQ: 0.55,
    siblingDelta: 0.05,
    rootBlockQ: 0.45,
  },
  bonuses: {
    focusedAns: 0.05,
    editAns: 0.05,
  },
  refinementRegex:
    /\b(but|however|actually|instead|rather|though|although|except|refine|update|change|modify|for me|for us)\b/i,
  explicitChildRegex: /\b(add|new (node|card|child)|branch|child)\b/i,
};

// ---- at top of src/lib/embeddingRouter.ts (near other consts) ----
const DEBUG_ROUTING = process.env.DEBUG_ROUTING === "1";

function logRouteDebug(...args: any[]) {
  if (DEBUG_ROUTING) console.log("[routing]", ...args);
}


/** ---------- Placement helpers ---------- */
type Rect = { x: number; y: number; w: number; h: number };
const CARD_W = 450;
const CARD_H = 200;
const SPACING = 50;
const WORLD_W = 5000;
const WORLD_H = 3000;

function rectOf(c: Card): Rect {
  return { x: c.x ?? 0, y: c.y ?? 0, w: c.w ?? CARD_W, h: c.h ?? CARD_H };
}
function intersects(a: Rect, b: Rect) {
  return !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
}
function clamp(r: Rect, WW = WORLD_W, WH = WORLD_H) {
  const x = Math.max(0, Math.min(WW - r.w, r.x));
  const y = Math.max(0, Math.min(WH - r.h, r.y));
  return { ...r, x, y };
}
function tryPlaceAt(r: Rect, cards: Card[], parentId: string | number, WW = WORLD_W, WH = WORLD_H) {
  const clamped = clamp(r, WW, WH);
  for (const c of cards) {
    if (String(c.id) === String(parentId)) continue;
    if (intersects(clamped, rectOf(c))) return null;
  }
  return clamped;
}
function nearestBlockOnRay(
  originX: number,
  originY: number,
  dirX: number,
  dirY: number,
  cards: Card[],
  parentId: string | number,
  WW = WORLD_W,
  WH = WORLD_H
): number {
  const tMax =
    dirX > 0 ? (WW - originX) / dirX :
    dirX < 0 ? (0 - originX) / dirX :
    dirY > 0 ? (WH - originY) / dirY :
    dirY < 0 ? (0 - originY) / dirY : 0;

  let best = tMax;
  const O = 1e-6;

  for (const c of cards) {
    if (String(c.id) === String(parentId)) continue;
    const r = rectOf(c);

    if (Math.abs(dirX) >= Math.abs(dirY)) {
      if (originY >= r.y - O && originY <= r.y + r.h + O) {
        const tx = dirX > 0 ? (r.x - originX) / dirX : ((r.x + r.w) - originX) / dirX;
        if (tx > O && tx < best) best = tx;
      }
    } else if (Math.abs(dirY) > 0) {
      if (originX >= r.x - O && originX <= r.x + r.w + O) {
        const ty = dirY > 0 ? (r.y - originY) / dirY : ((r.y + r.h) - originY) / dirY;
        if (ty > O && ty < best) best = ty;
      }
    }
  }
  return Math.max(0, best);
}

function sideClearance(parent: Card, cards: Card[], side: "right"|"left"|"top"|"bottom", WW = WORLD_W, WH = WORLD_H) {
  const r = rectOf(parent);
  const midRight = { x: r.x + r.w, y: r.y + r.h / 2 };
  const midLeft  = { x: r.x,       y: r.y + r.h / 2 };
  const midTop   = { x: r.x + r.w / 2, y: r.y };
  const midBot   = { x: r.x + r.w / 2, y: r.y + r.h };

  const dirs = {
    right: { o: midRight, dx: 1, dy: 0 },
    left:  { o: midLeft,  dx: -1, dy: 0 },
    top:   { o: midTop,   dx: 0, dy: -1 },
    bottom:{ o: midBot,   dx: 0, dy: 1 },
  }[side];

  return nearestBlockOnRay(dirs.o.x, dirs.o.y, dirs.dx, dirs.dy, cards, parent.id, WW, WH);
}

export function positionChildCardSmart(
  parentCard: Card,
  existingCards: Card[],
  opts?: {
    childW?: number; childH?: number; spacing?: number;
    worldW?: number; worldH?: number; fanSpan?: number; fanStep?: number; maxSteps?: number;
  }
): { position: { x:number; y:number; w:number; h:number }, fromSide: "left"|"right"|"top"|"bottom", toSide: "left"|"right"|"top"|"bottom" } {
  const w  = opts?.childW ?? CARD_W;
  const h  = opts?.childH ?? CARD_H;
  const S  = opts?.spacing ?? SPACING;
  const WW = opts?.worldW ?? WORLD_W;
  const WH = opts?.worldH ?? WORLD_H;
  const FAN_SPAN = opts?.fanSpan ?? 120;
  const FAN_STEP = opts?.fanStep ?? 24;
  const MAX_STEPS = opts?.maxSteps ?? 24;

  const r = rectOf(parentCard);

  const clear = {
    right: sideClearance(parentCard, existingCards, "right", WW, WH),
    left:  sideClearance(parentCard, existingCards, "left", WW, WH),
    top:   sideClearance(parentCard, existingCards, "top", WW, WH),
    bottom:sideClearance(parentCard, existingCards, "bottom", WW, WH),
  };
  const side = (Object.entries(clear).sort((a,b)=>b[1]-a[1])[0][0]) as "right"|"left"|"top"|"bottom";

  const anchors = {
    right: () => ({ x: r.x + r.w + S, y: r.y + r.h/2 - h/2 }),
    left:  () => ({ x: r.x - S - w,   y: r.y + r.h/2 - h/2 }),
    top:   () => ({ x: r.x + r.w/2 - w/2, y: r.y - S - h }),
    bottom:() => ({ x: r.x + r.w/2 - w/2, y: r.y + r.h + S }),
  };

  const dir = {
    right: { dx: 1, dy: 0 },
    left:  { dx: -1, dy: 0 },
    top:   { dx: 0, dy: -1 },
    bottom:{ dx: 0, dy: 1 },
  }[side];

  let { x: baseX, y: baseY } = anchors[side]();

  for (let step = 0; step < MAX_STEPS; step++) {
    const offset = step * (S / 2);
    const trialBase = { x: baseX + offset * dir.dx, y: baseY + offset * dir.dy };
    const isHorizontal = side === "right" || side === "left";
    for (let d = -FAN_SPAN; d <= FAN_SPAN; d += FAN_STEP) {
      const tx = isHorizontal ? trialBase.x : trialBase.x + d;
      const ty = isHorizontal ? trialBase.y + d : trialBase.y;
      const placed = tryPlaceAt({ x: tx, y: ty, w, h }, existingCards, parentCard.id, WW, WH);
      if (placed) {
        const fromSide = side;
        const toSide = side === "right" ? "left" :
                       side === "left"  ? "right" :
                       side === "top"   ? "bottom" : "top";
        return { position: placed, fromSide, toSide };
      }
    }
  }

  const toSide = side === "right" ? "left" :
                 side === "left"  ? "right" :
                 side === "top"   ? "bottom" : "top";
  return { position: clamp({ x: baseX, y: baseY, w, h }, WW, WH), fromSide: side, toSide };
}

/** ---------- Similarity helpers ---------- */
function joinNodeContent(c: Card): string {
  const t = (c.text || "").trim();
  const a = (c.answer || "").trim();
  return [t, a].filter(Boolean).join("\n\n");
}
function cosine(a: number[], b: number[]) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) + 1e-8);
}

function applyBonuses(top: ScoredCard, ctx: RouteCtx, q: string) {
  const T = ROUTING.thresholds;
  let simQ = top.simQ;
  let simAns = top.simAns;

  if (ctx.focusedCardId && String(top.card.id) === String(ctx.focusedCardId)) {
    simAns += ROUTING.bonuses.focusedAns;
  }
  if (ctx.activeEditCardId && String(top.card.id) === String(ctx.activeEditCardId)) {
    simAns += ROUTING.bonuses.editAns;
  }

  const isRefine = ROUTING.refinementRegex.test(q);
  const isExplicitChild = ROUTING.explicitChildRegex.test(q);
  return { simQ, simAns, isRefine, isExplicitChild, T };
}

/** ---------- Routing ---------- */
export async function routeAnswer({
    q, ans, cards, ctx,
  }: {
    q: string; ans: string; cards: Card[]; ctx?: RouteCtx;
  }): Promise<RoutingOperation> {
    if (!cards.length) {
      logRouteDebug("no cards -> create_root");
      return { op: "create_root" };
    }
  
    const [embQ, embAns] = await Promise.all([embedText1536(q), embedText1536(ans)]);
  
    // Score cards
    const scored: ScoredCard[] = await Promise.all(
      cards.map(async (c) => {
        const all = joinNodeContent(c) || (c.text || "");
        const embC = await embedText1536(all);
        return {
          card: c,
          simQ: cosine(embQ, embC),
          simAns: cosine(embAns, embC),
          hasBody: !!(c.answer && c.answer.trim()),
        };
      })
    );
  
    // Rank
    const ranked = scored.sort((a, b) => (b.simQ + b.simAns) - (a.simQ + a.simAns));
    const top = ranked[0];
    const second = ranked[1];
  
    const { simQ, simAns, isRefine, isExplicitChild, T } = applyBonuses(top, ctx ?? {}, q);
  
    // Summarize the “crucial” bits:
    logRouteDebug("ctx", {
      focusedCardId: ctx?.focusedCardId ?? null,
      activeEditCardId: ctx?.activeEditCardId ?? null,
      isRefine, isExplicitChild
    });
    logRouteDebug("thresholds", T);
    logRouteDebug("top", {
      id: String(top.card.id),
      simQ_raw: top.simQ.toFixed(3),
      simAns_raw: top.simAns.toFixed(3),
      simQ_used: simQ.toFixed(3),
      simAns_used: simAns.toFixed(3),
      hasBody: top.hasBody
    });
    if (second) {
      logRouteDebug("second", {
        id: String(second.card.id),
        simQ: second.simQ.toFixed(3),
        simAns: second.simAns.toFixed(3),
        deltaQ: Math.abs(top.simQ - second.simQ).toFixed(3),
      });
    }
    logRouteDebug("top5", ranked.slice(0, 5).map(r => ({
      id: String(r.card.id),
      simQ: r.simQ.toFixed(3),
      simAns: r.simAns.toFixed(3),
      score: (r.simQ + r.simAns).toFixed(3),
    })));
  
    // Decision rules with explicit reason logs
    if (isExplicitChild && simQ >= T.childQ) {
      logRouteDebug("decision", { op: "create_child", reason: "explicit-child-verb", simQ, thresh: T.childQ, parentId: String(top.card.id) });
      return { op: "create_child", parentId: top.card.id };
    }
  
    if (ctx?.activeEditCardId && String(top.card.id) === String(ctx.activeEditCardId) && simAns >= 0.55) {
      logRouteDebug("decision", { op: "update", reason: "active-edit-soft-force", simAns, thresh: 0.55, targetId: String(top.card.id) });
      return { op: "update", targetId: top.card.id };
    }
  
    if (simAns >= T.updateStrong) {
      logRouteDebug("decision", { op: "update", reason: "updateStrong", simAns, thresh: T.updateStrong, targetId: String(top.card.id) });
      return { op: "update", targetId: top.card.id };
    }
  
    if (simAns >= T.updateLikelyAns && (simQ >= T.updateLikelyQ || isRefine)) {
      logRouteDebug("decision", { op: "update", reason: "updateLikelyAns+Q|refine", simAns, simQ, threshAns: T.updateLikelyAns, threshQ: T.updateLikelyQ, isRefine, targetId: String(top.card.id) });
      return { op: "update", targetId: top.card.id };
    }
  
    if (simAns >= T.childAnsLow && simAns < T.childAnsHigh && simQ >= T.childQ) {
      logRouteDebug("decision", { op: "create_child", reason: "child-window", simAns, simQ, window: [T.childAnsLow, T.childAnsHigh], threshQ: T.childQ, parentId: String(top.card.id) });
      return { op: "create_child", parentId: top.card.id };
    }
  
    if (second && top.simQ >= T.siblingQ && Math.abs(top.simQ - second.simQ) <= T.siblingDelta) {
      logRouteDebug("decision", { op: "sibling_and_link", reason: "top-two-close-on-Q", topQ: top.simQ, secondQ: second.simQ, threshQ: T.siblingQ, delta: Math.abs(top.simQ - second.simQ), deltaThresh: T.siblingDelta, siblingOf: String(top.card.id), linkTo: String(second.card.id) });
      return { op: "sibling_and_link", siblingOf: top.card.id, linkTo: second.card.id };
    }
  
    const anyReasonableQ = ranked.some(s => s.simQ >= T.rootBlockQ);
    if (anyReasonableQ) {
      logRouteDebug("decision", { op: "create_child", reason: "avoid-root-because-some-Q>=rootBlockQ", rootBlockQ: T.rootBlockQ, parentId: String(top.card.id) });
      return { op: "create_child", parentId: top.card.id };
    }
  
    logRouteDebug("decision", { op: "create_root", reason: "no-strong-match-anywhere" });
    return { op: "create_root" };
  }
  

/** ---------- Graph ops ---------- */
function sanitizeForFirestore<T>(o: T): T {
  return JSON.parse(JSON.stringify(o, (_, v) => (v === undefined ? null : v)));
}
export function prepareForFirestore(data: { cards: Card[]; edges: Edge[]; updatedAt: Date }) {
  return sanitizeForFirestore(data);
}

// ✅ Home position helper - ensures every card has a home position
function withHome(c: Card): Card {
  return { ...c, homeX: c.homeX ?? c.x, homeY: c.homeY ?? c.y };
}

function makeChildCard(base: Partial<Card> & { id: string | number }, parentId: string | number): Card {
  const { id, ...rest } = base;
  const card = { id, ...rest, ...(parentId != null ? { parent: parentId } : {}) };
  return withHome(card as Card);
}

export async function applyOperation({
  op, q, ans, cards, edges, model = "gpt-4o-mini",
  layoutAtCenter,
}: {
  op: RoutingOperation;
  q: string;
  ans: string;
  cards: Card[];
  edges: Edge[];
  model?: string;
  layoutAtCenter: () => { x: number; y: number; w: number; h: number };
}): Promise<{ cards: Card[]; edges: Edge[] }> {
  const nowId = Date.now();

  if (op.op === "update") {
    const target = cards.find(c => String(c.id) === String(op.targetId));
    if (!target) return { cards, edges };

    const merged = await mergeMarkdownSmart(target.answer || "", ans);

    return {
      cards: cards.map(c =>
        String(c.id) === String(op.targetId)
          ? { ...c, text: q, answer: merged, replacing: true }
          : c
      ),
      edges,
    };
  }

  if (op.op === "create_child") {
    const parentCard = cards.find(c => String(c.id) === String(op.parentId));
    if (!parentCard) {
      // fallback: create root
      const box = layoutAtCenter();
      const root = withHome({
        id: nowId, x: box.x, y: box.y, w: box.w, h: box.h,
        text: q, answer: ans, loading: false, model, isNew: true, createdAt: new Date(),
      } as Card);
      return { cards: [...cards, root], edges };
    }

    const { position, fromSide, toSide } = positionChildCardSmart(parentCard, cards, {
      worldW: WORLD_W, worldH: WORLD_H, spacing: SPACING, fanSpan: 120, fanStep: 24,
    });

    const child = makeChildCard({
      id: nowId, x: position.x, y: position.y, w: position.w, h: position.h,
      text: q, answer: ans, loading: false, model, isNew: true, createdAt: new Date(),
    }, op.parentId);

    const eId = `${op.parentId}->${nowId}-${Date.now()}-${Math.random().toString(36).slice(2,10)}`;
    const edge: Edge = { id: eId, from: op.parentId, to: nowId, fromSide, toSide };

    return { cards: [...cards, child], edges: [...edges, edge] };
  }

  if (op.op === "sibling_and_link") {
    const siblingCard = cards.find(c => String(c.id) === String(op.siblingOf));
    if (!siblingCard) {
      const box = layoutAtCenter();
      const root = withHome({
        id: nowId, x: box.x, y: box.y, w: box.w, h: box.h,
        text: q, answer: ans, loading: false, model, isNew: true, createdAt: new Date(),
      } as Card);
      return { cards: [...cards, root], edges };
    }

    const position = {
      x: siblingCard.x || 0,
      y: (siblingCard.y || 0) + (siblingCard.h || CARD_H) + SPACING,
      w: siblingCard.w || CARD_W,
      h: siblingCard.h || CARD_H,
    };

    const sib = withHome({
      id: nowId, x: position.x, y: position.y, w: position.w, h: position.h,
      text: q, answer: ans, loading: false, model, isNew: true, createdAt: new Date(),
      parent: siblingCard.parent,
    } as Card);

    const eId = `${nowId}->${op.linkTo}-${Date.now()}-${Math.random().toString(36).slice(2,10)}`;
    const link: Edge = { id: eId, from: nowId, to: op.linkTo, fromSide: "right", toSide: "left" };

    return { cards: [...cards, sib], edges: [...edges, link] };
  }

  // create_root
  const box = layoutAtCenter();
  const root = withHome({
    id: nowId, x: box.x, y: box.y, w: box.w, h: box.h,
    text: q, answer: ans, loading: false, model, isNew: true, createdAt: new Date(),
  } as Card);
  return { cards: [...cards, root], edges };
}
