// src/lib/assistant/router.ts
export type TaskKind = "layout" | "synth" | "search";

export function pickModel(task: TaskKind) {
  // Use gpt-4o for all planning tasks to get better consolidation and reasoning
  if (task === "synth") return "gpt-4o";
  if (task === "layout") return "gpt-4o";  // Changed from mini to full for better planning
  return "gpt-4o";  // Default to gpt-4o for quality
}

