/**
 * LLM Planning System for Graph-Aware Mindmap Authoring
 * Defines structured schemas and prompts for intelligent mindmap editing
 */

import { z } from "zod";

/**
 * Schema for LLM planning actions
 * Defines all possible operations the LLM can perform on the mindmap
 */
export const PlanSchema = z.object({
  actions: z.array(
    z.discriminatedUnion("type", [
      z.object({ 
        type: z.literal("update_node"), 
        nodeId: z.string(), 
        newText: z.string().min(1) 
      }),
      z.object({ 
        type: z.literal("create_child"), 
        parentId: z.string(), 
        text: z.string().min(1) 
      }),
      z.object({ 
        type: z.literal("create_sibling"), 
        siblingOf: z.string(), 
        text: z.string().min(1) 
      }),
      z.object({ 
        type: z.literal("add_edge"), 
        from: z.string(), 
        to: z.string() 
      }),
      z.object({
        type: z.literal("create_root"),
        text: z.string().min(1)
      })
    ])
  ).max(20)
});

export type Plan = z.infer<typeof PlanSchema>;

/**
 * Build system prompt for the LLM
 * Establishes the role and rules for mindmap editing
 */
export function buildSystemPrompt(mindmapTitle: string): string {
  return [
    "You are an intelligent mindmap editor assistant.",
    `You are working on a mindmap titled: "${mindmapTitle}"`,
    "",
    "Given the user's prompt and relevant nodes from the mindmap, choose the BEST action:",
    "",
    "DECISION TREE:",
    "1. If prompt asks to IMPROVE/REFINE existing content → update_node",
    "2. If prompt adds DETAIL/SUBTOPIC to existing concept → create_child", 
    "3. If prompt adds PEER concept at same level → create_sibling",
    "4. If prompt CONNECTS separate concepts → add_edge",
    "5. If prompt introduces COMPLETELY NEW topic → create_root",
    "",
    "ACTION PRIORITIES (choose highest applicable):",
    "🥇 update_node: 'improve X', 'fix Y', 'refine Z', 'update A with B'",
    "🥈 create_child: 'add details about X', 'explain Y further', 'break down Z'",
    "🥉 create_sibling: 'also consider X', 'another approach is Y', 'similarly Z'",
    "🏅 add_edge: 'X relates to Y', 'connect A and B', 'X influences Z'",
    "🔸 create_root: Only if truly unrelated to existing content",
    "",
    "EXAMPLES:",
    "• 'Add more details about React hooks' + retrieved[React] → create_child under React",
    "• 'Update the API to use v2' + retrieved[API] → update_node the API card",
    "• 'Also consider Vue.js' + retrieved[React] → create_sibling of React",
    "• 'Connect auth to database' + retrieved[auth,db] → add_edge between them",
    "",
    "Return ONLY valid JSON. Be decisive - pick the MOST appropriate single action.",
  ].join("\n");
}

/**
 * Build user prompt with context
 * Provides the LLM with user input and relevant context from retrieval
 */
export function buildUserPrompt({
  userPrompt, 
  retrieved, 
  nodesById, 
  edges
}: {
  userPrompt: string;
  retrieved: Array<{ nodeId: string; score: number }>;
  nodesById: Record<string, { text: string }>;
  edges: Array<{ from: string; to: string }>;
}): string {
  // Format retrieved nodes with their content
  const contextNodes = retrieved.map(({ nodeId, score }) => {
    const node = nodesById[nodeId];
    return {
      nodeId,
      relevanceScore: Math.round(score * 100) / 100,
      text: node?.text || "[Node text not found]"
    };
  });

  // Format edges for context
  const relevantEdges = edges.filter(edge => 
    retrieved.some(r => r.nodeId === edge.from || r.nodeId === edge.to)
  );

  // Build contextual guidance
  let guidance = "";
  if (retrieved.length > 0) {
    const topNode = contextNodes[0];
    guidance = `CONTEXT FOUND: Most relevant is "${topNode.text}" (score: ${topNode.relevanceScore}). `;
    
    if (userPrompt.toLowerCase().includes('detail') || userPrompt.toLowerCase().includes('more about')) {
      guidance += "→ Consider create_child to add details.";
    } else if (userPrompt.toLowerCase().includes('update') || userPrompt.toLowerCase().includes('improve') || userPrompt.toLowerCase().includes('change')) {
      guidance += "→ Consider update_node to modify existing content.";
    } else if (userPrompt.toLowerCase().includes('also') || userPrompt.toLowerCase().includes('another') || userPrompt.toLowerCase().includes('alternative')) {
      guidance += "→ Consider create_sibling for peer concept.";
    } else if (userPrompt.toLowerCase().includes('connect') || userPrompt.toLowerCase().includes('link') || userPrompt.toLowerCase().includes('relate')) {
      guidance += "→ Consider add_edge to connect concepts.";
    } else {
      guidance += "→ Analyze if this expands on existing content (create_child) or is new (create_root).";
    }
  } else {
    guidance = "NO CONTEXT FOUND: This appears to be a new concept. → Consider create_root.";
  }

  const payload = {
    userPrompt,
    guidance,
    context: {
      retrievedNodes: contextNodes,
      relevantEdges: relevantEdges.map(e => ({
        from: e.from,
        to: e.to,
        fromText: nodesById[e.from]?.text || "[Unknown]",
        toText: nodesById[e.to]?.text || "[Unknown]"
      })),
      totalNodesInMindmap: Object.keys(nodesById).length
    }
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Validate and parse LLM response
 * Ensures the response matches our schema
 */
export function parsePlanResponse(response: string): Plan {
  try {
    // Handle common LLM response formats
    let jsonStr = response.trim();
    
    // Remove markdown code blocks if present
    if (jsonStr.startsWith("```json")) {
      jsonStr = jsonStr.replace(/^```json\s*/, "").replace(/\s*```$/, "");
    } else if (jsonStr.startsWith("```")) {
      jsonStr = jsonStr.replace(/^```\s*/, "").replace(/\s*```$/, "");
    }

    const parsed = JSON.parse(jsonStr);
    
    // If no actions array, create a default create_root action
    if (!parsed.actions || !Array.isArray(parsed.actions)) {
      console.warn("LLM response missing actions array, creating default action");
      parsed.actions = [{
        type: "create_root",
        text: "New concept (LLM response parsing failed)"
      }];
    }
    
    return PlanSchema.parse(parsed);
  } catch (error) {
    console.error("Raw LLM response:", response);
    console.error("Parse error:", error);
    
    // Fallback: create a simple root action
    return {
      actions: [{
        type: "create_root",
        text: "New concept (failed to parse LLM response)"
      }]
    };
  }
}

/**
 * Validate plan against current mindmap state
 * Ensures referenced nodes exist and actions are valid
 */
export function validatePlan(
  plan: Plan, 
  nodesById: Record<string, any>
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const nodeIds = Object.keys(nodesById);

  for (const action of plan.actions) {
    switch (action.type) {
      case "update_node":
        if (!nodeIds.includes(action.nodeId)) {
          errors.push(`update_node: Node ${action.nodeId} does not exist`);
        }
        break;
        
      case "create_child":
        if (!nodeIds.includes(action.parentId)) {
          errors.push(`create_child: Parent node ${action.parentId} does not exist`);
        }
        break;
        
      case "create_sibling":
        if (!nodeIds.includes(action.siblingOf)) {
          errors.push(`create_sibling: Sibling node ${action.siblingOf} does not exist`);
        }
        break;
        
      case "add_edge":
        if (!nodeIds.includes(action.from)) {
          errors.push(`add_edge: From node ${action.from} does not exist`);
        }
        if (!nodeIds.includes(action.to)) {
          errors.push(`add_edge: To node ${action.to} does not exist`);
        }
        if (action.from === action.to) {
          errors.push(`add_edge: Cannot create self-referencing edge on ${action.from}`);
        }
        break;
        
      case "create_root":
        // No validation needed for create_root
        break;
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Generate a summary of planned actions for logging/debugging
 */
export function summarizePlan(plan: Plan): string {
  if (plan.actions.length === 0) {
    return "No actions planned";
  }

  const summary = plan.actions.map(action => {
    switch (action.type) {
      case "update_node":
        return `Update node ${action.nodeId}: "${action.newText.slice(0, 50)}..."`;
      case "create_child":
        return `Create child under ${action.parentId}: "${action.text.slice(0, 50)}..."`;
      case "create_sibling":
        return `Create sibling of ${action.siblingOf}: "${action.text.slice(0, 50)}..."`;
      case "add_edge":
        return `Connect ${action.from} → ${action.to}`;
      case "create_root":
        return `Create root: "${action.text.slice(0, 50)}..."`;
      default:
        return "Unknown action";
    }
  });

  return `${plan.actions.length} actions: ${summary.join("; ")}`;
}
