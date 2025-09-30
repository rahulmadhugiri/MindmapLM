import { NextRequest, NextResponse } from "next/server";
import { embedText, embedTextForStorage } from "@/lib/embeddings";
import { 
  rankLocal, 
  rankLocalHybrid,
  queryPinecone, 
  queryPineconeHybrid,
  upsertPinecone, 
  upsertPineconeWithEmbeddings,
  type KnownNode 
} from "@/lib/retrieval";
import { packForTokens, buildFinalPrompt } from "@/lib/pack";
import { callLLM } from "@/lib/llm";

type RequestBody = {
  prompt: string;
  model?: string;
  userId?: string;
  mindmapId?: string;
  knownNodes?: KnownNode[];
  newNodeId?: string;
};

export async function POST(request: NextRequest) {
  try {
    const body: RequestBody = await request.json();
    const { prompt, model, userId, mindmapId, knownNodes = [], newNodeId } = body;

    if (!prompt || !prompt.trim()) {
      return NextResponse.json(
        { error: "Prompt is required" }, 
        { status: 400 }
      );
    }

    // Step 1: Embed the user prompt
    let queryVec: number[];
    try {
      queryVec = await embedText(prompt);
    } catch (error) {
      console.error("Error embedding prompt:", error);
      return NextResponse.json(
        { error: "Failed to process prompt" }, 
        { status: 500 }
      );
    }

    // Step 2: Retrieve relevant context using hybrid embeddings when available
    let rankedNodes = [];
    const usePinecone = process.env.USE_PINECONE === "true";

    if (usePinecone && process.env.PINECONE_API_KEY && process.env.PINECONE_INDEX_URL) {
      try {
        // Query Pinecone with hybrid embedding support and mindmap scoping
        const pineconeResults = await queryPineconeHybrid(queryVec, 20, mindmapId, userId);
        
        // If Pinecone returns empty or we don't have a DB, fallback to local ranking with hybrid embeddings
        if (pineconeResults.length === 0 && knownNodes.length > 0) {
          console.log("Pinecone returned no results, falling back to local hybrid ranking");
          rankedNodes = await rankLocalHybrid(queryVec, knownNodes);
        } else {
          // Convert Pinecone results to ranked nodes format
          // Use the stored snippet from metadata if available
          rankedNodes = pineconeResults.map(result => ({
            id: result.id,
            text: result.metadata?.snippet || `[Content ${result.id}]`,
            score: result.score,
            nodeId: result.metadata?.nodeId
          }));
        }
      } catch (error) {
        console.error("Error querying Pinecone, falling back to local hybrid ranking:", error);
        rankedNodes = await rankLocalHybrid(queryVec, knownNodes);
      }
    } else {
      // Use local hybrid ranking when available, fallback to regular ranking
      try {
        rankedNodes = await rankLocalHybrid(queryVec, knownNodes);
      } catch (error) {
        console.error("Error with hybrid ranking, falling back to regular ranking:", error);
        rankedNodes = await rankLocal(queryVec, knownNodes);
      }
    }

    // Step 3: Pack context within token budget
    const { context: packedContext } = packForTokens(rankedNodes, {
      maxTokens: 6000,
      minScore: 0.25,
      perItemTokenCap: 450,
    });

    // Step 4: Build final prompt and call LLM
    const finalPrompt = buildFinalPrompt(packedContext, prompt);
    
    let text: string;
    try {
      text = await callLLM(model, finalPrompt);
    } catch (error) {
      console.error("Error calling LLM:", error);
      return NextResponse.json(
        { error: "Failed to generate response" }, 
        { status: 500 }
      );
    }

    // Step 5: Fire-and-forget - upsert the LLM response to Pinecone if configured and newNodeId provided
    console.log("Debug: usePinecone:", usePinecone, "newNodeId:", newNodeId, "PINECONE_API_KEY:", !!process.env.PINECONE_API_KEY, "PINECONE_INDEX_URL:", process.env.PINECONE_INDEX_URL);
    
    if (usePinecone && newNodeId && process.env.PINECONE_API_KEY && process.env.PINECONE_INDEX_URL) {
      console.log("Attempting Pinecone upsert for node:", newNodeId, "with response:", text.substring(0, 100) + "...");
      
      // Don't await - fire and forget
      // Embed the LLM's response text (not the prompt) for storage
      embedTextForStorage(text)
        .then(outputVec => {
          console.log("Generated text embedding of length:", outputVec.length);
          
          // For now, store as text embedding (graph embeddings will be computed separately)
          // In the future, this could be enhanced to compute graph embedding if we have the graph structure
          const upsertData = {
            id: `u:${userId || 'anon'}:m:${mindmapId || 'default'}:n:${newNodeId}`,
            values: outputVec, // Store the text embedding for now
            metadata: {
              userId,
              mindmapId: mindmapId || 'default',
              nodeId: newNodeId,
              model,
              createdAt: Date.now(),
              type: 'node',
              embeddingType: 'text', // Mark as text embedding
              snippet: text.slice(0, 512),
            },
            // Note: graph_embedding and hybrid_embedding will be null for now
            // These will be computed when graph embeddings are regenerated
            graph_embedding: undefined,
            hybrid_embedding: undefined
          };
          console.log("Upserting to Pinecone with ID:", upsertData.id);
          return upsertPineconeWithEmbeddings([upsertData]);
        })
        .catch(error => {
          console.error("Background Pinecone upsert failed:", error);
        });
    } else {
      if (!usePinecone) console.log("Pinecone disabled (USE_PINECONE != 'true')");
      if (!newNodeId) console.log("No newNodeId provided for upsert");
      if (!process.env.PINECONE_API_KEY) console.log("PINECONE_API_KEY not set");
      if (!process.env.PINECONE_INDEX_URL) console.log("PINECONE_INDEX_URL not set");
    }

    return NextResponse.json({ text });

  } catch (error) {
    console.error("Unhandled error in /api/generate:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
