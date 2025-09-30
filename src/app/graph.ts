// graph.ts
export type Rect = { x: number; y: number; w: number; h: number };
export type Side = 'left' | 'right' | 'top' | 'bottom';

export const CARD_W = 450;
export const CARD_H = 200;

// Large world size for the transform container
// Using large but reasonable numbers to avoid rendering issues
export const WORLD_W = 100000; // 100,000 units wide
export const WORLD_H = 100000; // 100,000 units high



const GAP = 40;          // space between cards
const PUSH_STEP = 24;    // nudge step when resolving
const MAX_PUSH_ITER = 60;

export function cardRect(c: { x: number; y: number; w?: number; h?: number }): Rect {
  return { x: c.x, y: c.y, w: c.w ?? CARD_W, h: c.h ?? CARD_H };
}

export function intersects(a: Rect, b: Rect): boolean {
  return !(
    a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y
  );
}

export function proposeSlot(src: Rect, side: 'left'|'right'|'top'|'bottom'): Rect {
  if (side === 'right')  return { x: src.x + src.w + GAP, y: src.y, w: CARD_W, h: CARD_H };
  if (side === 'left')   return { x: src.x - GAP - CARD_W, y: src.y, w: CARD_W, h: CARD_H };
  if (side === 'top')    return { x: src.x, y: src.y - GAP - CARD_H, w: CARD_W, h: CARD_H };
  return                 { x: src.x, y: src.y + src.h + GAP, w: CARD_W, h: CARD_H };
}

export function placeWithoutOverlap(
  desired: Rect,
  others: Rect[],
  side: 'left'|'right'|'top'|'bottom'
): Rect {
  let r = { ...desired };
  let iter = 0;
  const dir: [number, number] =
    side === 'right' ? [1, 0] :
    side === 'left'  ? [-1, 0] :
    side === 'top'   ? [0, -1] : [0, 1];

  while (iter++ < MAX_PUSH_ITER) {
    const hit = others.find(o => intersects(r, o));
    if (!hit) return r;
    r.x += dir[0] * PUSH_STEP;
    r.y += dir[1] * PUSH_STEP;
  }
  return r;
}

export function anchorOf(rect: Rect, side: 'left'|'right'|'top'|'bottom'): [number, number] {
  if (side === 'left')  return [rect.x, rect.y + rect.h / 2];
  if (side === 'right') return [rect.x + rect.w, rect.y + rect.h / 2];
  if (side === 'top')   return [rect.x + rect.w / 2, rect.y];
  if (side === 'bottom') return [rect.x + rect.w / 2, rect.y + rect.h];
  
  // Fallback (should never happen, but TypeScript might expect it)
  console.warn("Invalid side in anchorOf:", side);
  return [rect.x + rect.w / 2, rect.y + rect.h];
}

export function oppositeSide(side: 'left'|'right'|'top'|'bottom'): 'left'|'right'|'top'|'bottom' {
  if (side === 'left')  return 'right';
  if (side === 'right') return 'left';
  if (side === 'top')   return 'bottom';
  return 'top';
}

// No longer clamp to world bounds - allow infinite placement
export function clampRect(r: Rect): Rect {
  // Simply return the rect unchanged - no clamping
  return r;
}

/* ========================= NEW: side-aware curve ========================= */

export function sideNormal(side: Side): [number, number] {
  if (side === 'left')  return [-1, 0];
  if (side === 'right') return [ 1, 0];
  if (side === 'top')   return [ 0,-1];
  if (side === 'bottom') return [0, 1];
  
  // Fallback (should never happen)
  console.warn("Invalid side in sideNormal:", side);
  return [0, 1];
}

/**
 * Cubic Bézier path that leaves each card along its edge normal.
 * This makes top/bottom links exit vertically and left/right links exit horizontally.
 * Lines start directly at card edges for perfect visual connection.
 */
export function bezierPath(
  a: [number, number],
  aSide: Side,
  b: [number, number],
  bSide: Side
): string {
  const [x1, y1] = a;
  const [x2, y2] = b;

  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);

  // Increase handle distance for smoother curves
  const BASE_HANDLE = dist * 0.5;
  
  // Adjust handle length based on sides - consistent for all sides
  let handleA = Math.max(60, Math.min(300, BASE_HANDLE));
  let handleB = Math.max(60, Math.min(300, BASE_HANDLE));
  
  // No padding - lines should touch card edges directly
  const padA = 0;
  const padB = 0;

  const [nx1, ny1] = sideNormal(aSide);
  const [nx2, ny2] = sideNormal(bSide);

  const ax = x1 + nx1 * padA;
  const ay = y1 + ny1 * padA;
  const bx = x2 + nx2 * padB;
  const by = y2 + ny2 * padB;

  const c1x = ax + nx1 * handleA;
  const c1y = ay + ny1 * handleA;
  const c2x = bx + nx2 * handleB;
  const c2y = by + ny2 * handleB;

  // Ensure coordinates are valid numbers to avoid SVG rendering issues
  const coords = [ax, ay, c1x, c1y, c2x, c2y, bx, by];
  if (coords.some(isNaN)) {
    console.error("Invalid path coordinates", { a, aSide, b, bSide, coords });
    return ""; // Return empty path if coordinates are invalid
  }

  return `M ${ax} ${ay} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${bx} ${by}`;
}

/** Convenience: build the path directly from two rects + their sides. */
export function pathBetweenRects(r1: Rect, s1: Side, r2: Rect, s2: Side): string {
  return bezierPath(anchorOf(r1, s1), s1, anchorOf(r2, s2), s2);
}
