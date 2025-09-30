// src/lib/assistant/simulate.ts
import { MindmapState, Op, SimResult } from "./planTypes";

const WORLD_W = 8000, WORLD_H = 6000;
const CARD_W = 450, CARD_H = 300;
const CARD_SPACING = 60;

function clamp(v: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, v)); }

function placeNear(card: any, near: any, side?: string) {
  if (!near) {
    return {
      x: clamp(card.x ?? 1000, 0, WORLD_W - (card.w ?? CARD_W)),
      y: clamp(card.y ?? 800, 0, WORLD_H - (card.h ?? CARD_H)),
    };
  }

  const targetSide = typeof side === "string" ? side.toLowerCase() : undefined;
  const parentX = near.x ?? 0;
  const parentY = near.y ?? 0;
  const parentW = near.w ?? CARD_W;
  const parentH = near.h ?? CARD_H;
  const selfW = card.w ?? CARD_W;
  const selfH = card.h ?? CARD_H;

  const positions: Record<string, { x: number; y: number }> = {
    right: {
      x: parentX + parentW + CARD_SPACING,
      y: parentY,
    },
    left: {
      x: parentX - selfW - CARD_SPACING,
      y: parentY,
    },
    top: {
      x: parentX,
      y: parentY - selfH - CARD_SPACING,
    },
    bottom: {
      x: parentX,
      y: parentY + parentH + CARD_SPACING,
    },
  };

  const pos = (targetSide && positions[targetSide]) || positions.right;

  return {
    x: clamp(pos.x, 0, WORLD_W - selfW),
    y: clamp(pos.y, 0, WORLD_H - selfH),
  };
}

function rect(c: any) { return { x: c.x, y: c.y, w: c.w ?? CARD_W, h: c.h ?? CARD_H }; }
function overlaps(a: any, b: any) {
  return !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
}

export function simulateOnShadow(cur: MindmapState, actions: Op[]): SimResult {
  const next: MindmapState = {
    cards: JSON.parse(JSON.stringify(cur.cards || [])),
    edges: JSON.parse(JSON.stringify(cur.edges || [])),
    viewport: cur.viewport,
    model: cur.model,
  };

  const report = { created: 0, edited: 0, moved: 0, linked: 0, styled: 0, setModel: 0 };
  const errors: string[] = [];
  const touchedCards = new Set<string>();
  const touchedEdges = new Set<string>();

  const byId = new Map(next.cards.map(c => [String(c.id), c]));
  // Track newly created cards for reference resolution
  const newlyCreatedIds = new Map<string, string>();
  // Special map to track temporary C1, C2, etc., IDs used by the LLM
  const tempIds = new Map<string, string>();
  let createOrdinal = 0;

  const ensureNonOverlap = (c: any) => {
    const me = rect(c);
    for (const other of next.cards) {
      if (other.id === c.id) continue;
      const o = rect(other);
      if (overlaps(me, o)) {
        // nudge down
        c.y = clamp((o.y + o.h + 20), 0, WORLD_H - CARD_H);
      }
    }
  };

  const isTempId = (value: any) => typeof value === "string" && /^C\d+$/i.test(value);

  for (const op of actions) {
    try {
      switch (op.op) {
        case "create_card": {
          createOrdinal += 1;
          const placeholderLabel = op.id != null ? String(op.id) : `C${createOrdinal}`;
          const id = String(Date.now() + Math.floor(Math.random()*1e6));
          
          // Safely handle nearCardId reference
          let near = null;
          if (op.nearCardId) {
            // First check if the reference is a temporary ID like C1, C2, etc.
            // Try multiple resolution paths
            const resolvedIdFromTemp = tempIds.get(String(op.nearCardId));
            const resolvedIdFromNewlyCreated = newlyCreatedIds.get(String(op.nearCardId));
            
            if (resolvedIdFromTemp) {
              near = byId.get(resolvedIdFromTemp);
            } else if (resolvedIdFromNewlyCreated) {
              near = byId.get(resolvedIdFromNewlyCreated);
            } else {
              near = byId.get(String(op.nearCardId));
            }
            
            // If nearCardId doesn't resolve to an existing card, ignore it (don't error)
            if (!near && op.nearCardId) {
              console.log(`Warning: nearCardId=${op.nearCardId} not found, placing card at default position`);
            }
          }
          
          let x = typeof op.x === "number" ? op.x : undefined;
          let y = typeof op.y === "number" ? op.y : undefined;
          const preferredSide = typeof op.side === "string" ? op.side.toLowerCase() : undefined;

          if (x == null || y == null) {
            const p = placeNear({ x, y, w: CARD_W, h: CARD_H }, near, preferredSide);
            x = p.x; y = p.y;
          }
          
          // Create card with both text and answer fields populated
          const cardContent = op.text ?? "";
          console.log(`Creating card with content: "${cardContent}"`);
          const card = { 
            id, 
            x, 
            y, 
            w: CARD_W, 
            h: CARD_H, 
            text: cardContent, 
            answer: cardContent, 
            model: op.model ?? (cur.model || "gpt-4o"), 
            isNew: true 
          };
          next.cards.push(card);
          byId.set(id, card);
          
          // Track placeholder → real id mapping so later actions can reference it
          tempIds.set(placeholderLabel, id);
          newlyCreatedIds.set(placeholderLabel, id);
          
          ensureNonOverlap(card);
          report.created++;
          touchedCards.add(id);
          break;
        }
        case "edit_card": {
          // Resolve card ID from temp IDs first, then newly created cards
          let cardId = String(op.cardId);

          // Check for C1, C2 style temp ID
          const tempId = tempIds.get(cardId);
          if (tempId) cardId = tempId;

          // Then check for IDs created earlier in this plan
          const resolvedId = newlyCreatedIds.get(cardId);
          if (resolvedId) cardId = resolvedId;

          const c = byId.get(cardId);
          if (!c) {
            console.log(`Warning: edit_card cardId=${cardId} not found, skipping`);
            if (!isTempId(cardId)) {
              errors.push(`edit_card: missing ${cardId}`);
            }
            break;
          }

          if (op.patch?.mode === "unified" && op.patch.diff) {
            // TODO: apply unified diff; for v1 fallback to newAnswer/newText
          }

          // Fix escaped newlines: convert \\n to actual newlines
          if (typeof op.newAnswer === "string") {
            c.answer = op.newAnswer.replace(/\\n/g, '\n');
          }
          if (typeof op.newText === "string") {
            c.text = op.newText.replace(/\\n/g, '\n');
          }

          report.edited++;
          touchedCards.add(cardId);
          break;
        }
        case "move_card": {
          const c = byId.get(String(op.cardId));
          if (!c) { 
            if (!isTempId(op.cardId)) errors.push(`move_card: missing ${op.cardId}`);
            break; 
          }
          const preferredSide = typeof op.side === "string" ? op.side.toLowerCase() : undefined;
          if (op.x != null && op.y != null) {
            c.x = clamp(op.x, 0, WORLD_W - CARD_W);
            c.y = clamp(op.y, 0, WORLD_H - CARD_H);
          } else {
            const near = op.nearCardId ? byId.get(String(op.nearCardId)) : null;
            const p = placeNear(c, near, preferredSide);
            c.x = p.x; c.y = p.y;
          }
          ensureNonOverlap(c);
          report.moved++;
          touchedCards.add(String(op.cardId));
          break;
        }
        case "link_cards": {
          // Resolve 'from' card - check temp IDs, then newly created cards
          let fromId = String(op.from);
          
          // Check if this is a temporary ID like C1, C2
          const fromTempId = tempIds.get(fromId);
          if (fromTempId) fromId = fromTempId;
          
          // Then check if it's a card created earlier in this plan
          const resolvedFromId = newlyCreatedIds.get(fromId);
          if (resolvedFromId) fromId = resolvedFromId;
          
          // Resolve 'to' card - same process
          let toId = String(op.to);
          
          // Check if this is a temporary ID like C1, C2
          const toTempId = tempIds.get(toId);
          if (toTempId) toId = toTempId;
          
          // Then check if it's a card created earlier in this plan
          const resolvedToId = newlyCreatedIds.get(toId);
          if (resolvedToId) toId = resolvedToId;
          
          const a = byId.get(fromId);
          const b = byId.get(toId);
          
          // If either card doesn't exist, log a warning but don't fail the plan
          if (!a || !b) { 
            if (!a) console.log(`Warning: link_cards 'from' card ${fromId} not found`);
            if (!b) console.log(`Warning: link_cards 'to' card ${toId} not found`);
            if (!isTempId(fromId) && !isTempId(toId)) {
              errors.push(`link_cards: missing from/to`); 
            }
            break; 
          }
          
          if (fromId === toId) { errors.push(`link_cards: self-link`); break; }
          const exists = (next.edges || []).some((e:any) => String(e.from)===fromId && String(e.to)===toId);
          if (!exists) {
            const id = `${fromId}->${toId}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
            const orientation = (() => {
              if (!a || !b) return { fromSide: "right" as const, toSide: "left" as const };
              const dx = (b.x ?? 0) - (a.x ?? 0);
              const dy = (b.y ?? 0) - (a.y ?? 0);
              if (Math.abs(dx) >= Math.abs(dy)) {
                return dx >= 0
                  ? { fromSide: "right" as const, toSide: "left" as const }
                  : { fromSide: "left" as const, toSide: "right" as const };
              }
              return dy >= 0
                ? { fromSide: "bottom" as const, toSide: "top" as const }
                : { fromSide: "top" as const, toSide: "bottom" as const };
            })();
            next.edges.push({ id, from: fromId, to: toId, ...orientation });
            touchedEdges.add(id);
            report.linked++;
          }
          break;
        }
        case "style_card": {
          const c = byId.get(String(op.cardId));
          if (!c) { 
            if (!isTempId(op.cardId)) errors.push(`style_card: missing ${op.cardId}`);
            break; 
          }
          c.style = { ...(c.style || {}), ...(op.style || {}) };
          report.styled++;
          touchedCards.add(String(op.cardId));
          break;
        }
        case "set_model": {
          const c = byId.get(String(op.cardId));
          if (!c) {
            if (!isTempId(op.cardId)) errors.push(`set_model: missing ${op.cardId}`);
            break;
          }
          c.model = op.model;
          report.setModel++;
          touchedCards.add(String(op.cardId));
          break;
        }
        case "delete_card": {
          const cardId = String(op.cardId);
          const c = byId.get(cardId);
          if (!c) {
            if (!isTempId(op.cardId)) errors.push(`delete_card: missing ${op.cardId}`);
            break;
          }
          // Remove card from array
          const cardIndex = next.cards.findIndex(card => String(card.id) === cardId);
          if (cardIndex !== -1) {
            next.cards.splice(cardIndex, 1);
            byId.delete(cardId);
            touchedCards.add(cardId);
          }
          // Remove all edges connected to this card
          next.edges = next.edges.filter((e: any) => {
            const shouldRemove = String(e.from) === cardId || String(e.to) === cardId;
            if (shouldRemove) touchedEdges.add(String(e.id));
            return !shouldRemove;
          });
          break;
        }
      }
    } catch (e:any) {
      errors.push(`${op.op}: ${e.message || e}`);
    }
  }

  return {
    ok: errors.length === 0,
    report,
    errors: errors.length ? errors : undefined,
    next,
    touchedCardIds: Array.from(touchedCards),
    touchedEdgeIds: Array.from(touchedEdges),
  };
}
