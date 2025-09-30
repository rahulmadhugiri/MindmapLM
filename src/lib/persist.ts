"use client";

import { saveMindmap, loadMindmap } from "./mindmaps";

type Viewport = { x: number; y: number; scale: number };

export function debounce<T extends (...a:any[])=>void>(fn:T, ms:number){
  let t:any; return (...args:Parameters<T>)=>{ clearTimeout(t); t=setTimeout(()=>fn(...args), ms); };
}

// Helper function to remove undefined values recursively
function removeUndefined(obj: any): any {
  if (obj === null || obj === undefined) return null;
  
  if (Array.isArray(obj)) {
    return obj.map(removeUndefined);
  }
  
  if (typeof obj === "object") {
    const out: any = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined) {
        out[k] = removeUndefined(v);
      }
    }
    return out;
  }
  
  return obj;
}

export async function loadMap(uid: string, mapId: string) {
  const data = await loadMindmap(uid, mapId);
  if (!data) return null;
  
  const vp = (data as any).viewport;
  const viewportOk = vp && 
    typeof vp.x === "number" && 
    typeof vp.y === "number" && 
    typeof vp.scale === "number";
  
  if (!Array.isArray((data as any).cards) || 
      !Array.isArray((data as any).edges) || 
      !viewportOk) {
    return null;
  }
  
  return {
    cards: (data as any).cards,
    edges: (data as any).edges,
    viewport: (data as any).viewport,
    title: (data as any).title ?? "",
  };
}

export const saveMapDebounced = debounce(
  async (uid: string, mapId: string, data: { viewport: Viewport; cards: any[]; edges: any[]; title?: string }) => {
    try {
      // Clean the data to remove undefined values
      const cleanData = removeUndefined(data);
      await saveMindmap(uid, mapId, cleanData as any);
    } catch (error) {
      console.error("Error saving mindmap:", error);
    }
  },
  300
);
