/**
 * API endpoint for computing graph embeddings using Node2Vec
 * POST /api/graph-embeddings
 */

export const runtime = "nodejs";        // ensure not Edge
export const dynamic = "force-dynamic"; // avoid caching during dev

import { NextRequest, NextResponse } from "next/server";
import {
  computeMindmapEmbeddings,
  computeBatchEmbeddings,
  checkPythonSetup,
  Card,
} from "@/lib/graphEmbeddings";
import { upsertPineconeWithEmbeddings } from "@/lib/retrieval";
import { adminDb } from "@/lib/serverFirebase";

interface MindmapData {
  id: string;
  cards?: any[];
  edges?: any[];
  title?: string;
  slug?: string;
  ownerId?: string;
  model?: string;
  createdAt?: any;
  updatedAt?: any;
  [key: string]: any;
}

type RequestBody = {
  userId: string;
  mindmapId?: string;
  mindmapIds?: string[];
  cardIds?: string[];  // Optional: specific cards to update
  updatePinecone?: boolean;
  mode?: "single" | "batch" | "check";
};

type PineconeVector = {
  id: string;
  values: number[];
  metadata?: Record<string, any>;
  graph_embedding?: number[];
  hybrid_embedding?: number[];
};

function makePineconeItems(
  items: Array<{
    userId: string;
    mindmapId: string;
    card_id: string;
    hybrid_embedding?: number[] | null;
    graph_embedding?: number[] | null;
  }>
): PineconeVector[] {
  const out: PineconeVector[] = [];

  for (const e of items) {
    if (!Array.isArray(e.hybrid_embedding)) continue;

    const vec: PineconeVector = {
      id: `u:${e.userId}:m:${e.mindmapId}:n:${e.card_id}`,
      values: e.hybrid_embedding as number[],
      metadata: {
        userId: e.userId,
        mindmapId: e.mindmapId,
        nodeId: e.card_id,
        type: "node",
        createdAt: Date.now(),
        embeddingType: "hybrid",
      },
    };

    if (Array.isArray(e.graph_embedding)) {
      vec.graph_embedding = e.graph_embedding;
    }
    if (Array.isArray(e.hybrid_embedding)) {
      vec.hybrid_embedding = e.hybrid_embedding;
    }

    out.push(vec);
  }

  return out;
}

async function fetchMindmap(userId: string, mindmapId: string): Promise<MindmapData | null> {
  const ref = adminDb
    .collection("users")
    .doc(userId)
    .collection("mindmaps")
    .doc(mindmapId);

  const snap = await ref.get();
  if (!snap.exists) return null;

  return { id: snap.id, ...(snap.data() as any) } as MindmapData;
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as RequestBody;
    const {
      userId,
      mindmapId,
      mindmapIds,
      cardIds,
      updatePinecone = true,
      mode = "single",
    } = body;

    if (!userId) {
      return NextResponse.json({ error: "User ID is required" }, { status: 400 });
    }

    if (mode === "check") {
      const setupCheck = await checkPythonSetup();
      return NextResponse.json({
        pythonAvailable: setupCheck.available,
        error: setupCheck.error,
      });
    }

    // SINGLE
    if (mode === "single" && mindmapId) {
      try {
        const data = await fetchMindmap(userId, mindmapId);
        if (!data) {
          return NextResponse.json({ error: "Mindmap not found" }, { status: 404 });
        }

        // If cardIds is provided, filter to only those cards
        let cardsToProcess = data.cards ?? [];
        if (cardIds && cardIds.length > 0) {
          const cardIdSet = new Set(cardIds.map(id => String(id)));
          cardsToProcess = cardsToProcess.filter((card: any) => cardIdSet.has(String(card.id)));
        }

        const cards: Card[] = cardsToProcess.map((card: any) => ({
          id: card.id,
          parent: card.parent || undefined,
          text: card.text || "",
          text_embedding: card.text_embedding,
          mindmap_id: mindmapId,
        }));

        const edges = (data.edges ?? []).map((edge: any) => ({
          from: edge.from,
          to: edge.to,
          id: edge.id,
        }));

        const result = await computeMindmapEmbeddings(cards, edges, mindmapId);

        if (updatePinecone && process.env.USE_PINECONE === "true") {
          const pineconeItems = makePineconeItems(
            Object.values(result.embeddings).map((e: any) => ({
              userId,
              mindmapId,
              card_id: e.card_id,
              hybrid_embedding: e.hybrid_embedding ?? undefined,
              graph_embedding: e.graph_embedding ?? undefined,
            }))
          );
          if (pineconeItems.length > 0) {
            await upsertPineconeWithEmbeddings(pineconeItems);
          }
        }

        return NextResponse.json({
          success: true,
          mindmapId,
          embeddingsGenerated: Object.keys(result.embeddings).length,
          graphStats: result.graph_stats,
          updatedPinecone: updatePinecone && process.env.USE_PINECONE === "true",
        });
      } catch (err) {
        console.error("Error processing single mindmap:", err);
        return NextResponse.json(
          { error: `Failed to process mindmap: ${String(err)}` },
          { status: 500 }
        );
      }
    }

    // BATCH
    if (mode === "batch") {
      if (!mindmapIds || mindmapIds.length === 0) {
        return NextResponse.json(
          { error: "mindmapIds is required and cannot be empty for batch mode" },
          { status: 400 }
        );
      }

      try {
        const datasets: Array<{ mindmapId: string; cards: Card[]; edges: any[] }> = [];

        for (const mapId of mindmapIds) {
          const data = await fetchMindmap(userId, mapId);
          if (data) {
            const cards: Card[] = (data.cards ?? []).map((card: any) => ({
              id: card.id,
              parent: card.parent || undefined,
              text: card.text || "",
              text_embedding: card.text_embedding,
              mindmap_id: mapId,
            }));
            const edges = (data.edges ?? []).map((edge: any) => ({
              from: edge.from,
              to: edge.to,
              id: edge.id,
            }));
            datasets.push({ mindmapId: mapId, cards, edges });
          }
        }

        if (datasets.length === 0) {
          return NextResponse.json({ error: "No valid mindmaps found" }, { status: 404 });
        }

        const results = await computeBatchEmbeddings(datasets);

        let totalUpdated = 0;
        if (updatePinecone && process.env.USE_PINECONE === "true") {
          for (const r of results as any[]) {
            const pineconeItems = makePineconeItems(
              Object.values(r.embeddings).map((e: any) => ({
                userId,
                mindmapId: r.mindmap_id,
                card_id: e.card_id,
                hybrid_embedding: e.hybrid_embedding ?? undefined,
                graph_embedding: e.graph_embedding ?? undefined,
              }))
            );
            if (pineconeItems.length > 0) {
              await upsertPineconeWithEmbeddings(pineconeItems);
              totalUpdated += pineconeItems.length;
            }
          }
        }

        return NextResponse.json({
          success: true,
          processedMindmaps: results.length,
          totalEmbeddings: results.reduce(
            (sum: number, r: any) => sum + Object.keys(r.embeddings).length,
            0
          ),
          updatedPinecone: updatePinecone && process.env.USE_PINECONE === "true",
          pineconeUpdatesCount: totalUpdated,
          results: (results as any[]).map((r) => ({
            mindmapId: r.mindmap_id,
            embeddingsCount: Object.keys(r.embeddings).length,
            graphStats: r.graph_stats,
          })),
        });
      } catch (err) {
        console.error("Error in batch processing:", err);
        return NextResponse.json(
          { error: `Failed to process mindmaps: ${String(err)}` },
          { status: 500 }
        );
      }
    }

    return NextResponse.json(
      {
        error:
          "Invalid request. Provide {mode:'single', mindmapId} or {mode:'batch', mindmapIds[]} or {mode:'check'}.",
      },
      { status: 400 }
    );
  } catch (err) {
    console.error("Unhandled error in /api/graph-embeddings:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function GET() {
  const setupCheck = await checkPythonSetup();
  return NextResponse.json({
    status: "Graph embeddings API is running",
    pythonAvailable: setupCheck.available,
    pythonError: setupCheck.error,
    pineconeConfigured: !!(
      process.env.PINECONE_API_KEY && process.env.PINECONE_INDEX_URL
    ),
    usePinecone: process.env.USE_PINECONE === "true",
  });
}
