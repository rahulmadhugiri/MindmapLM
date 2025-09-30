// src/lib/assistant/planCompiler.ts
import { Plan, Op } from "./planTypes";

const ACTION_LINE = /^(create_card|edit_card|link_cards|move_card|style_card|set_model|delete_card)\b/i;

export function extractFirstFenced(code: string, tag: "json"|"actions"): string | null {
  const rx = new RegExp("```" + tag + "\\s*([\\s\\S]*?)```", "i");
  const m = rx.exec(code);
  return m ? m[1].trim() : null;
}

export function tryParseJsonPlan(s: string): Plan | null {
  try {
    const p = JSON.parse(s);
    
    // Handle correct format
    if (p && Array.isArray(p.actions)) {
      // First check if actions already have the correct format with "op" field
      if (p.actions.length > 0 && p.actions[0].op) {
        return p as Plan;
      }
      
      // Handle case where actions use "type" instead of "op" and "content" instead of "text" 
      // (format seen in repair attempts)
      if (p.actions.length > 0 && (p.actions[0].type || Object.keys(p.actions[0]).length === 1)) {
        const fixedActions: Op[] = [];
        
        for (const action of p.actions) {
          // Format: { type: "create", content: "..." }
          if (action.type === "create" && action.content) {
            fixedActions.push({
              op: "create_card",
              text: action.content
            });
          }
          // Format: { type: "edit", content: "..." } 
          else if (action.type === "edit" && action.content && fixedActions.length > 0) {
            // If it's an edit but we don't have a specific cardId, target the most recent card created
            fixedActions.push({
              op: "edit_card",
              cardId: "C1", // Use C1 as a placeholder for first card
              newAnswer: action.content
            });
          }
          // Format: { "create_card": { ... } } - object with operation as key
          else {
            const keys = Object.keys(action);
            if (keys.length !== 1) continue;
            
            const opType = keys[0];
            const opData = action[opType];
            
            // Handle specific operation types
            if (opType === 'create_card' && opData && typeof opData === 'object') {
             fixedActions.push({
                op: 'create_card',
                id: opData.id ?? opData.tempId,
                text: typeof opData.content === 'string' ? opData.content : 
                      typeof opData.text === 'string' ? opData.text : 
                      `${opData.title || ''}\n\n${opData.content || ''}`,
                nearCardId: opData.nearCardId ?? opData.near,
                x: typeof opData.x === 'number' ? opData.x : undefined,
                y: typeof opData.y === 'number' ? opData.y : undefined,
                model: opData.model,
                side: opData.side
              });
            } 
            else if (opType === 'link_cards' && opData && typeof opData === 'object') {
              if (opData.from && opData.to) {
                fixedActions.push({
                  op: 'link_cards',
                  from: String(opData.from),
                  to: String(opData.to)
                });
              }
            }
            // Add more operation type fixes here as needed
          }
        }
        
        if (fixedActions.length > 0) {
          return {
            turnId: p.turnId || String(Date.now()),
            actions: fixedActions
          };
        }
      }
    }
    
    // Last resort: If we got a simple string, try to create a card with it
    if (typeof p === 'string' && p.trim().length > 0) {
      return {
        turnId: String(Date.now()),
        actions: [{
          op: 'create_card',
          text: p.trim()
        }]
      };
    }
    
    return null;
  } catch { return null; }
}

function parseArgs(raw: string) {
  // parse k=v pairs where v can be """...""" or "..." or bareword
  const args: Record<string, any> = {};

  // Handle triple-quoted strings first (they can contain spaces, equals signs, etc.)
  const tripleQuoteRe = /(\w+)\s*=\s*"""([\s\S]*?)"""/g;
  let match;
  const processedRanges: Array<{start: number, end: number}> = [];

  while ((match = tripleQuoteRe.exec(raw))) {
    const key = match[1];
    const value = match[2];
    args[key] = value;
    processedRanges.push({start: match.index, end: match.index + match[0].length});
  }

  // Remove processed triple-quoted parts to avoid re-processing
  let remaining = raw;
  for (let i = processedRanges.length - 1; i >= 0; i--) {
    const range = processedRanges[i];
    remaining = remaining.slice(0, range.start) + remaining.slice(range.end);
  }

  // Now handle regular quoted strings and barewords
  const regularRe = /(\w+)\s*=\s*(?:"([^"]*)"|(\S+))/g;
  while ((match = regularRe.exec(remaining))) {
    const key = match[1];
    const value = match[2] ?? match[3];
    if (!(key in args)) { // Don't override triple-quoted values
      args[key] = value;
    }
  }

  return args;
}

export function parseActionsDSL(s: string): Plan | null {
  const lines = s.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const actions: Op[] = [];
  for (const ln of lines) {
    if (!ACTION_LINE.test(ln)) continue;

    // Extract verb (first word) and rest (everything after first space)
    const firstSpaceIdx = ln.indexOf(' ');
    if (firstSpaceIdx === -1) continue; // No arguments, skip

    const verb = ln.substring(0, firstSpaceIdx);
    const rest = ln.substring(firstSpaceIdx + 1).trim();
    const args = parseArgs(rest);

    switch (verb) {
      case "create_card":
        actions.push({
          op: "create_card",
          id: args.id,
          text: String(args.text ?? ""),
          nearCardId: args.nearCardId,
          x: args.x ? Number(args.x) : undefined,
          y: args.y ? Number(args.y) : undefined,
          model: args.model,
          side: args.side as any
        });
        break;
      case "edit_card":
        actions.push({
          op: "edit_card",
          cardId: String(args.cardId),
          newAnswer: args.newAnswer,
          newText: args.newText
        });
        break;
      case "link_cards":
        actions.push({ op: "link_cards", from: String(args.from), to: String(args.to) });
        break;
      case "move_card":
        actions.push({
          op: "move_card",
          cardId: String(args.cardId),
          nearCardId: args.nearCardId,
          x: args.x ? Number(args.x) : undefined,
          y: args.y ? Number(args.y) : undefined,
          side: args.side as any
        });
        break;
      case "style_card":
        actions.push({
          op: "style_card",
          cardId: String(args.cardId),
          style: { bg: args.bg, border: args.border }
        });
        break;
      case "set_model":
        actions.push({ op: "set_model", cardId: String(args.cardId), model: String(args.model) });
        break;
      case "delete_card":
        actions.push({ op: "delete_card", cardId: String(args.cardId) });
        break;
    }
  }
  if (!actions.length) return null;
  return { turnId: crypto.randomUUID?.() || String(Date.now()), actions };
}

export function compilePlan(llmText: string): Plan | null {
  const j = extractFirstFenced(llmText, "json");
  if (j) {
    const plan = tryParseJsonPlan(j);
    if (plan && plan.actions.length > 0) return plan;
  }
  const a = extractFirstFenced(llmText, "actions");
  if (a) {
    const plan = parseActionsDSL(a);
    if (plan && plan.actions.length > 0) return plan;
  }
  return null;
}

export function enforceCaps(actions: Op[], caps = { MAX_ACTIONS: 8, MAX_CREATES: 3 }): Op[] {
  const out: Op[] = [];
  let creates = 0;
  for (const op of actions) {
    if (out.length >= caps.MAX_ACTIONS) break;
    if (op.op === "create_card") {
      if (creates >= caps.MAX_CREATES) continue;
      creates++;
    }
    out.push(op);
  }

  // coalesce multiple edit_card per card
  const lastEdit: Record<string, Op> = {};
  const coalesced: Op[] = [];
  for (const op of out) {
    if (op.op !== "edit_card") { coalesced.push(op); continue; }
    const key = String(op.cardId);
    lastEdit[key] = op; // last wins
  }
  // add the final edits in original order
  const seen = new Set<string>();
  for (const op of out) {
    if (op.op !== "edit_card") continue;
    const key = String(op.cardId);
    const final = lastEdit[key];
    if (!seen.has(key) && final) {
      coalesced.push(final);
      seen.add(key);
    }
  }
  // plus non-edits already pushed
  const placeholderLimit = creates;
  const withinCreateBudget = (value: unknown) => {
    if (typeof value !== "string") return true;
    const match = value.match(/^C(\d+)$/i);
    if (!match) return true;
    const idx = Number.parseInt(match[1], 10);
    if (!Number.isFinite(idx)) return true;
    return idx <= placeholderLimit;
  };

  return coalesced.filter(op => {
    switch (op.op) {
      case "edit_card":
      case "style_card":
      case "set_model":
        return withinCreateBudget(op.cardId);
      case "move_card":
        return withinCreateBudget(op.cardId) && withinCreateBudget(op.nearCardId);
      case "link_cards":
        return withinCreateBudget(op.from) && withinCreateBudget(op.to);
      case "create_card":
        return true;
      default:
        return true;
    }
  });
}
