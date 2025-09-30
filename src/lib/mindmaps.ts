import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs,
  orderBy, query, serverTimestamp, updateDoc, where, Timestamp
} from "firebase/firestore";
import { db } from "./firebase";
import { slugifyTitle } from "./slug";

export type MindmapDoc = {
  ownerId: string;        // uid
  title: string;          // display title
  slug: string;           // unique per user, derived from title
  viewport?: any;
  cards: any[];
  edges: any[];
  model?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
};

/**
 * Returns a reference to the mindmaps collection for a user
 */
function mapsCol(uid: string) {
  return collection(db, "users", uid, "mindmaps");
}

/**
 * Returns a reference to a specific mindmap document
 */
function mapDoc(uid: string, id: string) {
  return doc(db, "users", uid, "mindmaps", id);
}

/**
 * Ensure slug is unique for this user (when creating/renaming)
 * Appends number suffixes (-2, -3, etc.) if needed
 */
export async function uniqueSlugForUser(uid: string, desiredTitle: string, excludeMapId?: string) {
  const base = slugifyTitle(desiredTitle);
  let slug = base;
  let n = 2;

  // Check existing docs with this slug
  // (loop because we might add -2, -3, etc.)
  while (true) {
    const q = query(mapsCol(uid), where("slug", "==", slug));
    const snap = await getDocs(q);
    const conflict = snap.docs.find(d => d.id !== excludeMapId);
    if (!conflict) return slug;
    slug = `${base}-${n++}`;
  }
}

/**
 * Create a new mindmap with a stable auto-id; return that id
 */
export async function createMindmap(uid: string, title: string, seed?: Partial<MindmapDoc>) {
  const slug = await uniqueSlugForUser(uid, title);
  const ref = await addDoc(mapsCol(uid), {
    ownerId: uid,
    title,
    slug,
    cards: seed?.cards ?? [],
    edges: seed?.edges ?? [],
    viewport: seed?.viewport ?? null,
    model: seed?.model ?? "gpt-5",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id; // stable id you'll use everywhere
}

/**
 * List all mindmaps for a user, ordered by last updated
 */
export async function listMindmaps(uid: string) {
  const q = query(mapsCol(uid), orderBy("updatedAt", "desc"));
  const s = await getDocs(q);
  return s.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
}

/**
 * Load a specific mindmap by ID
 */
export async function loadMindmap(uid: string, mapId: string) {
  const snap = await getDoc(mapDoc(uid, mapId));
  return snap.exists() ? { id: snap.id, ...(snap.data() as any) } : null;
}

/**
 * Save changes to a mindmap
 */
export async function saveMindmap(uid: string, mapId: string, patch: Partial<MindmapDoc>) {
  await updateDoc(mapDoc(uid, mapId), { ...patch, updatedAt: serverTimestamp() });
}

/**
 * Rename a mindmap (id stays the same)
 */
export async function renameMindmap(uid: string, mapId: string, newTitle: string) {
  const newSlug = await uniqueSlugForUser(uid, newTitle, mapId);
  await updateDoc(mapDoc(uid, mapId), {
    title: newTitle,
    slug: newSlug,
    updatedAt: serverTimestamp(),
  });
  return { id: mapId, slug: newSlug, title: newTitle };
}

/**
 * Delete a mindmap
 */
export async function deleteMindmap(uid: string, mapId: string) {
  await deleteDoc(mapDoc(uid, mapId));
}

/**
 * Server-side loadMap using Admin SDK (for API routes)
 * This is used in the assistant system
 */
export async function loadMapServer(uid: string, mapId: string) {
  // This is a placeholder that will be imported from serverFirebase in the API route
  // The actual implementation uses adminDb from serverFirebase
  throw new Error("Use adminDb directly in API routes. Import from @/lib/serverFirebase");
}
