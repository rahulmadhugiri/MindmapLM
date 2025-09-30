/**
 * Batch Graph Processing Utilities
 * Provides utilities for processing multiple mindmaps for graph embeddings
 */

import { listMindmaps, loadMindmap } from './mindmaps';
import { computeBatchEmbeddings, Card } from './graphEmbeddings';
import { upsertPineconeWithEmbeddings } from './retrieval';

export interface BatchProcessingOptions {
  userId: string;
  mindmapIds?: string[];       // Specific mindmaps to process, or all if not provided
  updatePinecone?: boolean;    // Whether to update Pinecone index
  maxConcurrency?: number;     // Maximum concurrent processing
}

export interface BatchProcessingResult {
  success: boolean;
  processedMindmaps: number;
  totalEmbeddings: number;
  pineconeUpdates: number;
  errors: string[];
  results: Array<{
    mindmapId: string;
    embeddingsCount: number;
    graphStats: {
      nodes: number;
      edges: number;
      is_connected: boolean;
    };
    error?: string;
  }>;
}

/**
 * Load mindmap data and convert to Card format
 */
async function loadMindmapAsCards(userId: string, mindmapId: string): Promise<Card[] | null> {
  try {
    const mindmapData = await loadMindmap(userId, mindmapId);
    if (!mindmapData) {
      return null;
    }

    // Convert to Card format expected by graph embeddings
    const cards: Card[] = (mindmapData.cards || []).map((card: any) => ({
      id: card.id,
      parent: card.parent || undefined,
      text: card.text || '',
      text_embedding: card.text_embedding,
      mindmap_id: mindmapId
    }));

    return cards;
  } catch (error) {
    console.error(`Error loading mindmap ${mindmapId}:`, error);
    return null;
  }
}

/**
 * Process a batch of mindmaps for graph embeddings
 */
export async function processBatchGraphEmbeddings(
  options: BatchProcessingOptions
): Promise<BatchProcessingResult> {
  const { userId, mindmapIds, updatePinecone = true, maxConcurrency = 3 } = options;
  
  const result: BatchProcessingResult = {
    success: false,
    processedMindmaps: 0,
    totalEmbeddings: 0,
    pineconeUpdates: 0,
    errors: [],
    results: []
  };

  try {
    // Get list of mindmaps to process
    let targetMindmapIds: string[];
    
    if (mindmapIds && mindmapIds.length > 0) {
      targetMindmapIds = mindmapIds;
    } else {
      // Load all user's mindmaps
      const userMindmaps = await listMindmaps(userId);
      targetMindmapIds = userMindmaps.map(m => m.id);
    }

    if (targetMindmapIds.length === 0) {
      result.success = true;
      return result;
    }

    console.log(`Processing ${targetMindmapIds.length} mindmaps for user ${userId}`);

    // Load mindmap data in batches to control memory usage
    const mindmapData = [];
    
    for (let i = 0; i < targetMindmapIds.length; i += maxConcurrency) {
      const batch = targetMindmapIds.slice(i, i + maxConcurrency);
      
      const batchPromises = batch.map(async (mindmapId) => {
        const cards = await loadMindmapAsCards(userId, mindmapId);
        return { mindmapId, cards };
      });
      
      const batchResults = await Promise.all(batchPromises);
      
      // Filter out failed loads and add to mindmap data
      for (const { mindmapId, cards } of batchResults) {
        if (cards && cards.length > 0) {
          mindmapData.push({ mindmapId, cards });
        } else {
          result.errors.push(`Failed to load mindmap ${mindmapId} or it has no cards`);
        }
      }
    }

    if (mindmapData.length === 0) {
      result.errors.push("No valid mindmaps found to process");
      return result;
    }

    console.log(`Loaded ${mindmapData.length} valid mindmaps, computing embeddings...`);

    // Compute batch embeddings
    const embeddingResults = await computeBatchEmbeddings(mindmapData);

    // Update Pinecone if requested
    let totalPineconeUpdates = 0;
    if (updatePinecone && process.env.USE_PINECONE === "true") {
      console.log("Updating Pinecone with hybrid embeddings...");
      
      for (const embeddingResult of embeddingResults) {
        try {
          const pineconeItems = Object.values(embeddingResult.embeddings)
            .filter(embedding => embedding.hybrid_embedding)
            .map(embedding => ({
              id: `u:${userId}:m:${embeddingResult.mindmap_id}:n:${embedding.card_id}`,
              values: embedding.hybrid_embedding!,
              metadata: {
                userId,
                mindmapId: embeddingResult.mindmap_id,
                nodeId: embedding.card_id,
                type: 'node',
                createdAt: Date.now(),
                embeddingType: 'hybrid'
              },
              graph_embedding: embedding.graph_embedding || undefined,
              hybrid_embedding: embedding.hybrid_embedding || undefined
            }));

          if (pineconeItems.length > 0) {
            await upsertPineconeWithEmbeddings(pineconeItems);
            totalPineconeUpdates += pineconeItems.length;
          }
        } catch (error) {
          const errorMsg = `Failed to update Pinecone for mindmap ${embeddingResult.mindmap_id}: ${error}`;
          console.error(errorMsg);
          result.errors.push(errorMsg);
        }
      }
    }

    // Compile results
    result.processedMindmaps = embeddingResults.length;
    result.totalEmbeddings = embeddingResults.reduce(
      (sum, r) => sum + Object.keys(r.embeddings).length, 
      0
    );
    result.pineconeUpdates = totalPineconeUpdates;
    result.results = embeddingResults.map(r => ({
      mindmapId: r.mindmap_id,
      embeddingsCount: Object.keys(r.embeddings).length,
      graphStats: r.graph_stats
    }));
    result.success = true;

    console.log(`Batch processing complete: ${result.processedMindmaps} mindmaps, ${result.totalEmbeddings} embeddings, ${result.pineconeUpdates} Pinecone updates`);

  } catch (error) {
    const errorMsg = `Batch processing failed: ${error instanceof Error ? error.message : String(error)}`;
    console.error(errorMsg);
    result.errors.push(errorMsg);
  }

  return result;
}

/**
 * Process a single mindmap for graph embeddings
 */
export async function processSingleMindmapEmbeddings(
  userId: string,
  mindmapId: string,
  updatePinecone: boolean = true
): Promise<{
  success: boolean;
  embeddingsCount: number;
  graphStats?: any;
  error?: string;
}> {
  try {
    const cards = await loadMindmapAsCards(userId, mindmapId);
    
    if (!cards || cards.length === 0) {
      return {
        success: false,
        embeddingsCount: 0,
        error: "Mindmap not found or has no cards"
      };
    }

    // Use batch processing for single mindmap
    const batchResult = await processBatchGraphEmbeddings({
      userId,
      mindmapIds: [mindmapId],
      updatePinecone,
      maxConcurrency: 1
    });

    if (batchResult.success && batchResult.results.length > 0) {
      const result = batchResult.results[0];
      return {
        success: true,
        embeddingsCount: result.embeddingsCount,
        graphStats: result.graphStats
      };
    } else {
      return {
        success: false,
        embeddingsCount: 0,
        error: batchResult.errors.join('; ') || "Unknown error"
      };
    }

  } catch (error) {
    return {
      success: false,
      embeddingsCount: 0,
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

/**
 * Get batch processing status/statistics
 */
export function getBatchProcessingStats(result: BatchProcessingResult): {
  summary: string;
  details: any;
} {
  const summary = result.success 
    ? `Successfully processed ${result.processedMindmaps} mindmaps with ${result.totalEmbeddings} embeddings` +
      (result.pineconeUpdates > 0 ? ` and ${result.pineconeUpdates} Pinecone updates` : '')
    : `Failed to process mindmaps: ${result.errors.join('; ')}`;

  const details = {
    success: result.success,
    processedMindmaps: result.processedMindmaps,
    totalEmbeddings: result.totalEmbeddings,
    pineconeUpdates: result.pineconeUpdates,
    errorCount: result.errors.length,
    errors: result.errors,
    mindmapResults: result.results
  };

  return { summary, details };
}


