import { embedText } from "./embeddings";

// Pinecone configuration
const PINECONE_INDEX_URL = process.env.PINECONE_INDEX_URL!;
const PINECONE_API_KEY = process.env.PINECONE_API_KEY!;
const DIM = 1536; // OpenAI text-embedding-3-small dimension

export type KnownNode = { 
  id: string; 
  text: string; 
  text_embedding?: number[];
  hybrid_embedding?: number[];
  mindmap_id?: string;
};

export type RetrievedNode = {
  id: string;          // vector id, e.g. u:<uid>:m:<mid>:n:<cardId>
  score: number;       // similarity
  metadata: {
    userId: string; 
    mindmapId: string; 
    nodeId: string;
    type?: string;
    snippet?: string;
    embeddingType?: string;
  };
};

export type RankedNode = {
  id: string;
  text: string;
  score: number;
  nodeId?: string;
};

/**
 * Calculate cosine similarity between two vectors
 */
function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (vecA.length !== vecB.length) {
    throw new Error("Vectors must have the same length");
  }

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }

  if (normA === 0 || normB === 0) {
    return 0;
  }

  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Rank nodes locally by embedding them and computing cosine similarity
 * Fallback when USE_PINECONE=false or Pinecone is empty
 */
export async function rankLocal(
  queryVec: number[], 
  nodes: KnownNode[]
): Promise<RankedNode[]> {
  if (!nodes.length) {
    return [];
  }

  const rankedNodes: RankedNode[] = [];

  for (const node of nodes) {
    try {
      const nodeVec = await embedText(node.text);
      const score = cosineSimilarity(queryVec, nodeVec);
      
      rankedNodes.push({
        id: node.id,
        text: node.text,
        score,
      });
    } catch (error) {
      console.error(`Error embedding node ${node.id}:`, error);
      // Include with score 0 if embedding fails
      rankedNodes.push({
        id: node.id,
        text: node.text,
        score: 0,
      });
    }
  }

  // Sort by score descending
  return rankedNodes.sort((a, b) => b.score - a.score);
}

/**
 * Query Pinecone for similar vectors
 * Returns array of matching IDs with scores
 */
export async function queryPinecone(
  vector: number[], 
  topK: number, 
  filter?: object
): Promise<Array<{ id: string; score: number; metadata?: any }>> {
  const pineconeApiKey = process.env.PINECONE_API_KEY;
  const pineconeIndexUrl = process.env.PINECONE_INDEX_URL;

  if (!pineconeApiKey || !pineconeIndexUrl) {
    console.warn("Pinecone not configured (missing API key or index URL), falling back to local ranking");
    return [];
  }

  try {
    // Use the full Pinecone endpoint URL from environment variables
    const url = `${pineconeIndexUrl}/query`;
    console.log("Querying Pinecone at:", url);
    
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Api-Key": pineconeApiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        vector,
        topK,
        filter,
        includeMetadata: true, // Include metadata to get snippet and other info
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("Pinecone query error response:", errorText);
      throw new Error(`Pinecone query failed: ${response.status} ${response.statusText} - ${errorText}`);
    }

    const data = await response.json();
    console.log("Pinecone query returned:", data.matches?.length || 0, "matches");
    // Return matches with metadata
    return data.matches?.map((match: any) => ({
      id: match.id,
      score: match.score,
      metadata: match.metadata
    })) || [];
  } catch (error) {
    console.error("Error querying Pinecone:", error);
    return [];
  }
}

/**
 * Rank nodes locally using hybrid embeddings when available
 */
export async function rankLocalHybrid(
  queryVec: number[], 
  nodes: KnownNode[]
): Promise<RankedNode[]> {
  if (!nodes.length) {
    return [];
  }

  const rankedNodes: RankedNode[] = [];

  for (const node of nodes) {
    try {
      let nodeVec: number[];
      
      // Prefer hybrid embedding, fallback to text embedding, then generate fresh embedding
      if (node.hybrid_embedding && node.hybrid_embedding.length > 0) {
        nodeVec = node.hybrid_embedding;
      } else if (node.text_embedding && node.text_embedding.length > 0) {
        nodeVec = node.text_embedding;
      } else {
        nodeVec = await embedText(node.text);
      }

      const score = cosineSimilarity(queryVec, nodeVec);
      
      rankedNodes.push({
        id: node.id,
        text: node.text,
        score,
        nodeId: node.id,
      });
    } catch (error) {
      console.error(`Error embedding node ${node.id}:`, error);
      // Include with score 0 if embedding fails
      rankedNodes.push({
        id: node.id,
        text: node.text,
        score: 0,
        nodeId: node.id,
      });
    }
  }

  // Sort by score descending
  return rankedNodes.sort((a, b) => b.score - a.score);
}

/**
 * Query Pinecone for similar vectors with hybrid embedding support
 * Automatically scopes to specific mindmap if provided
 */
export async function queryPineconeHybrid(
  vector: number[], 
  topK: number, 
  mindmapId?: string,
  userId?: string
): Promise<Array<{ id: string; score: number; metadata?: any }>> {
  const filter: any = {};
  
  if (mindmapId) {
    filter.mindmapId = mindmapId;
  }
  
  if (userId) {
    filter.userId = userId;
  }

  return queryPinecone(vector, topK, Object.keys(filter).length > 0 ? filter : undefined);
}

/**
 * Search for similar cards using hybrid embeddings within a specific mindmap
 */
export async function searchByHybridEmbedding(
  queryEmbedding: number[],
  mindmapId: string,
  userId?: string,
  topK: number = 5
): Promise<Array<{ id: string; score: number; metadata?: any }>> {
  const usePinecone = process.env.USE_PINECONE === "true";
  
  if (usePinecone && process.env.PINECONE_API_KEY && process.env.PINECONE_INDEX_URL) {
    return queryPineconeHybrid(queryEmbedding, topK, mindmapId, userId);
  }
  
  // Fallback to local ranking would require loading all cards from the mindmap
  // This would need to be implemented based on your data loading patterns
  console.warn("Pinecone not available, hybrid search fallback not implemented");
  return [];
}

/**
 * Query Pinecone with strict filtering by user and mindmap
 * Designed for retrieval-augmented authoring with 1536D vectors
 */
export async function queryPineconeFiltered({
  userId, 
  mindmapId, 
  vector, 
  topK = 8
}: { 
  userId: string; 
  mindmapId: string; 
  vector: number[]; 
  topK?: number; 
}): Promise<RetrievedNode[]> {
  if (!Array.isArray(vector) || vector.length !== DIM) {
    throw new Error(`queryPinecone: vector dim ${vector?.length} != ${DIM}`);
  }
  
  if (!PINECONE_API_KEY || !PINECONE_INDEX_URL) {
    throw new Error("Pinecone not configured - missing API key or index URL");
  }

  const body = {
    topK,
    includeMetadata: true,
    vector,
    filter: { 
      userId, 
      mindmapId, 
      type: "node" 
    }, // server-side filter
  };

  try {
    const res = await fetch(`${PINECONE_INDEX_URL}/query`, {
      method: "POST",
      headers: { 
        "Content-Type": "application/json", 
        "Api-Key": PINECONE_API_KEY 
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const errorText = await res.text();
      throw new Error(`Pinecone query failed: ${res.status} ${errorText}`);
    }

    const data = await res.json();
    
    return (data.matches ?? []).map((m: any) => ({
      id: m.id,
      score: m.score,
      metadata: m.metadata || {},
    }));
  } catch (error) {
    console.error("Error in queryPineconeFiltered:", error);
    throw error;
  }
}

/**
 * Upsert vectors to Pinecone with support for graph and hybrid embeddings
 */
export async function upsertPineconeWithEmbeddings(
  items: Array<{ 
    id: string; 
    values: number[]; 
    metadata?: object;
    graph_embedding?: number[];
    hybrid_embedding?: number[];
  }>
): Promise<void> {
  // Prepare vectors for upsert - use hybrid embedding if available, otherwise use provided values
  const vectors = items.map(item => ({
    id: item.id,
    values: item.hybrid_embedding || item.values,
    metadata: {
      ...item.metadata,
      has_graph_embedding: !!item.graph_embedding,
      has_hybrid_embedding: !!item.hybrid_embedding,
      embedding_type: item.hybrid_embedding ? 'hybrid' : (item.graph_embedding ? 'graph' : 'text')
    }
  }));

  return upsertPinecone(vectors);
}

/**
 * Upsert vectors to Pinecone
 * Fire-and-forget operation for updating the index
 */
export async function upsertPinecone(
  items: Array<{ id: string; values: number[]; metadata?: object }>
): Promise<void> {
  const pineconeApiKey = process.env.PINECONE_API_KEY;
  const pineconeIndexUrl = process.env.PINECONE_INDEX_URL;

  if (!pineconeApiKey || !pineconeIndexUrl || !items.length) {
    return;
  }

  try {
    const url = `${pineconeIndexUrl}/vectors/upsert`;
    console.log("Upserting to Pinecone at:", url);
    console.log("Upsert payload:", JSON.stringify({ vectors: items }, null, 2));
    
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Api-Key": pineconeApiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        vectors: items,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("Pinecone upsert error response:", errorText);
      throw new Error(`Pinecone upsert failed: ${response.status} ${response.statusText} - ${errorText}`);
    }

    const result = await response.json();
    console.log(`Successfully upserted ${items.length} items to Pinecone:`, result);
  } catch (error) {
    console.error("Error upserting to Pinecone:", error);
    // Don't throw - this is fire-and-forget
  }
}

// Bias-aware ranking functionality for assistant system
export interface RetrievalHit {
  cardId: string;
  text: string;       // small window (answer or text)
  score: number;      // cosine simil (higher=better)
  meta?: any;
}

export function rankWithContext(
  hits: RetrievalHit[],
  options: {
    focusBias?: Map<string, number>;
    graphBoost?: Map<string, number>;
    alpha?: number; // cosine
    beta?: number;  // focus
    gamma?: number; // graph
  } = {}
) {
  const {
    focusBias = new Map(),
    graphBoost = new Map(),
    alpha = 1.0,
    beta = 0.6,
    gamma = 0.3,
  } = options;

  const maxFocus = Math.max(0.0001, ...Array.from(focusBias.values()));
  const maxGraph = Math.max(0.0001, ...Array.from(graphBoost.values()));

  return hits
    .map(h => {
      const fb = (focusBias.get(h.cardId) || 0) / maxFocus;
      const gb = (graphBoost.get(h.cardId) || 0) / maxGraph;
      return { ...h, score: alpha * h.score + beta * fb + gamma * gb };
    })
    .sort((a, b) => b.score - a.score);
}

/**
 * Helper function to query Pinecone with namespace support for the assistant system
 * This is a convenience wrapper around the existing queryPineconeFiltered
 */
export async function pineconeQuery(
  vector: number[],
  options: {
    topK?: number;
    namespace?: string;  // format: "userId:mindmapId"
    userId?: string;
    mindmapId?: string;
  }
): Promise<Array<{ id: string; score: number; metadata?: any }>> {
  const { topK = 12, namespace, userId, mindmapId } = options;
  
  // Parse namespace if provided
  let actualUserId = userId;
  let actualMindmapId = mindmapId;
  
  if (namespace && namespace.includes(':')) {
    const [nsUserId, nsMindmapId] = namespace.split(':');
    actualUserId = actualUserId || nsUserId;
    actualMindmapId = actualMindmapId || nsMindmapId;
  }
  
  if (!actualUserId || !actualMindmapId) {
    throw new Error("pineconeQuery requires userId and mindmapId");
  }
  
  return queryPineconeFiltered({
    userId: actualUserId,
    mindmapId: actualMindmapId,
    vector,
    topK
  });
}
