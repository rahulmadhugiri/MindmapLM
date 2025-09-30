// src/lib/assistant/focus.ts
import { getFirestore, Timestamp, FieldValue } from "firebase-admin/firestore";
import { adminDb as db } from "@/lib/serverFirebase"; // your admin Firestore export

export type FocusBias = Map<string, number>;

export async function getRecentBehaviorEvents(uid: string, mapId: string, n = 10) {
  const col = db.collection("users").doc(uid).collection("mindmaps").doc(mapId).collection("behavior");
  const snap = await col.orderBy("at", "desc").limit(n).get();
  return snap.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
}

function recencyWeight(eventTsSec: number, nowSec: number, halfLifeSec = 300) {
  const dt = Math.max(0, nowSec - eventTsSec);
  const lambda = Math.log(2) / halfLifeSec;
  return Math.exp(-lambda * dt);
}

export function computeFocusBias(
  cards: Array<{ id: string; isVisible?: boolean; isExpanded?: boolean; isSelected?: boolean; isPinned?: boolean }>,
  events: Array<{ at?: Timestamp | { seconds?: number }; type: string; cardId?: string; meta?: any }>
) {
  const bias: FocusBias = new Map();
  const nowSec = Math.floor(Date.now() / 1000);
  const summaryLines: string[] = [];

  // live flags
  for (const c of cards) {
    let w = 0;
    if (c.isVisible)  w += 0.20;
    if (c.isExpanded) w += 0.25;
    if (c.isSelected) w += 0.30;
    if (c.isPinned)   w += 0.35;
    if (w > 0) bias.set(String(c.id), (bias.get(String(c.id)) || 0) + w);
  }

  // last-10 events
  for (const ev of events) {
    const s = (ev.at instanceof Timestamp) ? ev.at.seconds : (typeof (ev.at as any)?.seconds === "number" ? (ev.at as any).seconds : nowSec);
    const rw = recencyWeight(s, nowSec);

    let inc = 0;
    switch (ev.type) {
      case "expand":       inc = 0.35 * rw; break;
      case "pin":          inc = 0.40 * rw; break;
      case "edit":         inc = 0.45 * rw; break;
      case "move":         inc = 0.15 * rw; break;
      case "view_in":      inc = 0.20 * rw; break;
      case "color_change": inc = 0.10 * rw; break;
      case "model_change": inc = 0.10 * rw; break;
      default:             inc = 0.05 * rw; break;
    }
    if (ev.cardId) bias.set(ev.cardId, (bias.get(ev.cardId) || 0) + inc);

    // short human summary (fed to planner)
    const label = ev.cardId ? `card:${ev.cardId}` : "";
    if (ev.type === "model_change" && ev.meta?.old_model && ev.meta?.new_model) {
      summaryLines.push(`model_change ${label} ${ev.meta.old_model}→${ev.meta.new_model}`);
    } else if (ev.type === "color_change" && ev.meta?.old_bg && ev.meta?.new_bg) {
      summaryLines.push(`color_change ${label} ${ev.meta.old_bg}→${ev.meta.new_bg}`);
    } else if (ev.cardId) {
      summaryLines.push(`${ev.type} ${label}`);
    } else {
      summaryLines.push(`${ev.type}`);
    }
  }

  return { bias, summaryLines: summaryLines.slice(0, 6) };
}

