import {
  doc, getDoc, setDoc, serverTimestamp,
  collection, writeBatch, query, orderBy, getDocs, limit, Timestamp
} from "firebase/firestore";
import { db } from "@/lib/firebase";

// Local type definitions to avoid import issues
export type CardId = string;

export interface CardBehavior {
  isVisible?: boolean;
  isExpanded?: boolean;
  isSelected?: boolean;
  interactedAt?: any | null; // Client Timestamp (for arrays)
  isPinned?: boolean;
}

export interface BehaviorEvent {
  id: string;
  type: string; // Event types: expand|collapse|pin|unpin|edit|delete|restore|color_change|style_change|model_change|create|move|resize|select|deselect|link_add|link_remove|zoom|pan|undo|redo|view_in|view_out
  cardId?: CardId;
  at: any;
  meta?: Record<string, any>; // Additional context (old_value, new_value, coordinates, etc.)
}

export interface BehaviorLogDoc {
  events: BehaviorEvent[];
  updatedAt?: any;
}

type MapKey = string; // `${uid}|${mapId}`

/** Apply the same shallow card-by-card merge to local state immediately. */
export function applyBehaviorPatchLocal(
  getCardsSnapshot: () => any[],
  setCards: (updater: (prev: any[]) => any[]) => void,
  patchByCardId: Record<CardId, Partial<CardBehavior>>
) {
  const latest = getCardsSnapshot();
  if (!Array.isArray(latest)) return;

  setCards(prev =>
    prev.map(c => {
      const p = patchByCardId[String(c.id)];
      if (!p) return c;
      return { ...c, ...p };
    })
  );
}

// --- Debounced behavior patcher for cards array ---
const behaviorBuffers = new Map<MapKey, Record<CardId, Partial<CardBehavior>>>();
const behaviorTimers  = new Map<MapKey, any>();
const lastSavedCards  = new Map<MapKey, string>();

const DEBOUNCE_MS = 800;

export function scheduleBehaviorPatchDebounced(
  uid: string,
  mapId: string,
  patchByCardId: Record<CardId, Partial<CardBehavior>>,
  getCardsSnapshot: () => any[], // pass a function that returns the latest local cards array
  setCards?: (updater: (prev: any[]) => any[]) => void   // 👈 optional
) {
  const key = `${uid}|${mapId}`;
  const buf = behaviorBuffers.get(key) ?? {};

  // Merge, and normalize interactedAt => client timestamp (for arrays)
  Object.entries(patchByCardId).forEach(([id, patch]) => {
    const next: any = { ...(buf[id] ?? {}), ...patch };
    if ("interactedAt" in next) next.interactedAt = Timestamp.now(); // 👈 client timestamp for arrays
    buf[id] = next;
  });
  behaviorBuffers.set(key, buf);

  // 👇 Apply locally NOW to avoid saveMap overwriting later
  if (setCards) {
    const localPatch = Object.fromEntries(
      Object.entries(patchByCardId).map(([id, p]) => {
        const next: any = { ...p };
        if ("interactedAt" in next) next.interactedAt = Timestamp.now(); // client timestamp for arrays
        return [id, next];
      })
    );
    applyBehaviorPatchLocal(getCardsSnapshot, setCards, localPatch);
  }

  clearTimeout(behaviorTimers.get(key));
  behaviorTimers.set(key, setTimeout(async () => {
    try {
      const localCards = getCardsSnapshot();
      if (!Array.isArray(localCards)) return;

      // apply buffered shallow patches to matching cards by id
      const nextCards = localCards.map((c: any) => {
        const p = buf[c.id];
        if (!p) return c;
        return { ...c, ...p };
      });

      // Exclude interactedAt from dedupe check since serverTimestamp serializes inconsistently
      const nextStr = JSON.stringify(nextCards.map(c => {
        const { interactedAt, ...rest } = c;
        return rest;
      }));
      if (lastSavedCards.get(key) === nextStr) {
        behaviorBuffers.delete(key);
        return;
      }

      const mapRef = doc(db, "users", uid, "mindmaps", mapId);
      await setDoc(mapRef, { cards: nextCards, updatedAt: serverTimestamp() }, { merge: true });
      console.log(`✓ behavior patch saved ${Object.keys(buf).length} card(s) to ${mapRef.path}`);
      lastSavedCards.set(key, nextStr);
      behaviorBuffers.delete(key);
    } catch (e) {
      console.error("✗ behavior patch failed:", e);
    }
  }, DEBOUNCE_MS));
}

// --- Queued, throttled behavior events (capped to last 10) ---
const eventQueues = new Map<MapKey, BehaviorEvent[]>();
const eventTimers = new Map<MapKey, any>();
const EVENT_FLUSH_MS = 5000;

export function queueBehaviorEvent(
  uid: string,
  mapId: string,
  ev: Omit<BehaviorEvent, "id"|"at"> & { id?: string }
) {
  const key = `${uid}|${mapId}`;
  const q = eventQueues.get(key) ?? [];
  q.push({ ...ev, id: ev.id ?? Math.random().toString(36).slice(2), at: null as any });
  eventQueues.set(key, q);

  // lazy-start timer
  if (!eventTimers.get(key)) {
    eventTimers.set(key, setTimeout(() => {
      flushBehaviorEventsNow(uid, mapId).catch(() => {});
    }, EVENT_FLUSH_MS));
  }

  // DEV: force immediate flush so you can see it in the console right away
  if (process.env.NODE_ENV !== "production") {
    flushBehaviorEventsNow(uid, mapId).catch(()=>{});
  }
}

export async function flushBehaviorEventsNow(uid: string, mapId: string) {
  const key = `${uid}|${mapId}`;
  const q = eventQueues.get(key);
  if (!q || q.length === 0) return;

  try {
    // Store events directly in behavior collection for simplicity
    const eventsCol = collection(
      db,
      "users", uid,
      "mindmaps", mapId,
      "behavior"
    );

    const batch = writeBatch(db);

    console.log("→ flushing", q.length, "events to events subcollection");

    for (const e of q) {
      const id = e.id ?? Math.random().toString(36).slice(2);
      const ref = doc(eventsCol, id);
      batch.set(ref, { ...e, id, at: serverTimestamp() }); // ✅ allowed (not in array)
    }

    await batch.commit();
    console.log("✓ flushed", q.length, "events");

    // Prune old events to keep only latest 10
    const snap = await getDocs(query(eventsCol, orderBy("at", "desc")));
    let i = 0;
    const prune = writeBatch(db);
    snap.forEach(d => { if (++i > 10) prune.delete(d.ref); });
    if (i > 10) {
      await prune.commit();
      console.log("✓ pruned", i - 10, "old events");
    }

  } catch (err) {
    console.error("✗ flushBehaviorEventsNow failed:", err);
  } finally {
    eventQueues.set(key, []);
    clearTimeout(eventTimers.get(key));
    eventTimers.delete(key);
  }
}

// Helper to read latest 10 events from the behavior collection
export async function getLatestBehaviorEvents(uid: string, mapId: string): Promise<BehaviorEvent[]> {
  try {
    const eventsCol = collection(
      db, "users", uid, "mindmaps", mapId, "behavior"
    );
    const snap = await getDocs(query(eventsCol, orderBy("at", "desc"), limit(10)));
    return snap.docs.map(d => d.data() as BehaviorEvent).reverse(); // oldest first
  } catch (err) {
    console.error("✗ getLatestBehaviorEvents failed:", err);
    return [];
  }
}

// Helper to seed the behavior collection (optional)
export async function seedBehaviorCollection(uid: string, mapId: string) {
  try {
    // Create a dummy event document to initialize the collection
    const dummyRef = doc(db, "users", uid, "mindmaps", mapId, "behavior", "init");
    await setDoc(dummyRef, {
      type: "collection_init",
      at: serverTimestamp(),
      meta: { purpose: "Initialize behavior collection" }
    }, { merge: true });
    console.log("✓ seeded behavior collection");
  } catch (err) {
    console.error("✗ seedBehaviorCollection failed:", err);
  }
}

// Attach lifecycle listeners to flush queue
export function attachBehaviorFlushListeners(uid: string, mapId: string) {
  const onVis = () => { if (document.visibilityState === "hidden") flushBehaviorEventsNow(uid, mapId).catch(()=>{}); };
  const onHide = () => { flushBehaviorEventsNow(uid, mapId).catch(()=>{}); };
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("pagehide", onHide);
  window.addEventListener("beforeunload", onHide);
  return () => {
    document.removeEventListener("visibilitychange", onVis);
    window.removeEventListener("pagehide", onHide);
    window.removeEventListener("beforeunload", onHide);
  };
}
