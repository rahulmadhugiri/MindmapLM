// src/lib/assistant/commit.ts
import { adminDb as db } from "@/lib/serverFirebase";
import { FieldValue } from "firebase-admin/firestore";
import { MindmapState } from "./planTypes";

export async function commitMindmap(userId: string, mapId: string, next: MindmapState) {
  // Use Admin SDK batch for atomic commit
  const batch = db.batch();
  const ref = db.collection("users").doc(userId).collection("mindmaps").doc(mapId);

  // Debug log to check what's being saved
  console.log("Committing to Firestore:", {
    cardCount: next.cards.length,
    edgeCount: next.edges.length,
    firstCardPreview: next.cards.length > 0 ? {
      id: next.cards[0].id,
      text: next.cards[0].text?.substring(0, 50),
      answer: next.cards[0].answer?.substring(0, 50),
    } : null
  });

  batch.set(
    ref,
    {
      cards: next.cards,
      edges: next.edges,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await batch.commit();
}

// fire-and-forget: compute embeddings for touched cardIds
export async function queueReembeddings(userId: string, mapId: string, cardIds: string[]) {
  if (!cardIds || cardIds.length === 0) return;

  try {
    // Call the graph-embeddings API to update embeddings for changed cards
    // This runs in the background and doesn't block the response
    const baseUrl = process.env.NEXT_PUBLIC_BASE_URL ||
                    (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000');

    // Fire-and-forget: Don't await, just trigger the update
    fetch(`${baseUrl}/api/graph-embeddings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId,
        mindmapId: mapId,
        cardIds
      }),
    }).catch(err => {
      console.warn("Background embedding update failed (non-critical):", err);
    });
  } catch (err) {
    console.warn("Failed to queue re-embeddings:", err);
  }
}
