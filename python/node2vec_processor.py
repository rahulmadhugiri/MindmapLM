# python/node2vec_processor.py
import sys
import json
import os
import warnings

# Quiet noisy deps
warnings.filterwarnings("ignore", category=UserWarning)
warnings.filterwarnings("ignore", module="pkg_resources")

import networkx as nx
from node2vec import Node2Vec

# Default graph embedding dimension
EMB_DIM = int(os.getenv("GRAPH_EMBED_DIM", "64"))
# Target text-embedding dimension for hybrids (fallback if we can't infer from data)
TARGET_TEXT_DIM_FALLBACK = int(os.getenv("TEXT_EMBED_DIM", "1536"))

def _as_str(x):
    try:
        return str(x)
    except Exception:
        return None

def _tile_to_dim(vec, D):
    """Repeat-trim a 1D list to exactly length D."""
    if not isinstance(vec, list) or len(vec) == 0 or D <= 0:
        return None
    k = (D + len(vec) - 1) // len(vec)
    return (vec * k)[:D]

def build_graph(payload_mindmap):
    """
    Build a directed graph from:
      - cards[].id as nodes
      - parent->child edges from cards[].parent
      - explicit edges[] which can be:
          * list/tuple of 2: [from, to]
          * dict with {from: ..., to: ...}
    """
    G = nx.DiGraph()

    cards = payload_mindmap.get("cards", [])
    edges = payload_mindmap.get("edges", [])

    # Add nodes
    for c in cards:
        nid = _as_str(c.get("id"))
        if nid:
            G.add_node(nid)

    # Parent->child edges from cards
    for c in cards:
        child = _as_str(c.get("id"))
        parent = c.get("parent")
        if parent is not None:
            parent = _as_str(parent)
            if parent and child and parent in G and child in G:
                G.add_edge(parent, child)

    # Explicit edges (support objects or pairs)
    for e in edges:
        a = b = None
        if isinstance(e, (list, tuple)) and len(e) == 2:
            a, b = _as_str(e[0]), _as_str(e[1])
        elif isinstance(e, dict):
            a, b = _as_str(e.get("from")), _as_str(e.get("to"))
        if a and b and a in G and b in G:
            G.add_edge(a, b)

    return G

def embed_graph(G):
    """
    Run Node2Vec on the undirected projection for structure embeddings.
    Returns:
      vecs: {node_id: [float]*EMB_DIM}
      stats: {nodes, edges, is_connected}
    """
    if G.number_of_nodes() == 0:
        return {}, {"nodes": 0, "edges": 0, "is_connected": True}

    # Undirected often works better for structure-only embeddings
    UG = G.to_undirected()

    # Node2Vec config: CPU-only (workers=1), modest walk params
    n2v = Node2Vec(
        UG,
        dimensions=EMB_DIM,
        walk_length=16,
        num_walks=50,
        workers=1,
        quiet=True
    )
    model = n2v.fit(window=10, min_count=1, batch_words=128)

    vecs = {str(n): model.wv[str(n)].tolist() for n in UG.nodes}
    is_connected = nx.is_connected(UG) if UG.number_of_nodes() > 0 else True

    return vecs, {
        "nodes": UG.number_of_nodes(),
        "edges": UG.number_of_edges(),
        "is_connected": is_connected
    }

def _detect_text_dim(cards):
    """Try to infer the text-embedding dimension present in the payload."""
    dims = [len(c.get("text_embedding", []) or []) for c in cards if isinstance(c.get("text_embedding"), list)]
    return max(dims) if dims else None

def process_mindmap(mm):
    """
    mm: {
      mindmap_id: str,
      cards: [{ id, parent?, text_embedding? }, ...],
      edges: see build_graph()
    }
    Produces:
      {
        "mindmap_id": ...,
        "embeddings": {
           card_id: {
             card_id: str,
             graph_embedding: [float]*EMB_DIM | None,
             hybrid_embedding: [float]*TEXT_DIM | None
           }, ...
        },
        "graph_stats": { nodes, edges, is_connected }
      }
    """
    G = build_graph(mm)
    graph_vecs, stats = embed_graph(G)

    cards = mm.get("cards", [])
    # Choose target hybrid dimension: prefer actual text dims, else env fallback
    detected_dim = _detect_text_dim(cards)
    target_text_dim = detected_dim or TARGET_TEXT_DIM_FALLBACK

    out = {}

    for c in cards:
        cid = _as_str(c.get("id"))
        if not cid:
            continue

        text_vec = c.get("text_embedding")
        graph_vec = graph_vecs.get(cid)

        hybrid = None

        if isinstance(text_vec, list) and isinstance(graph_vec, list):
            # Blend: tile graph vec to text dimension, 70% text + 30% graph
            tiled_graph = _tile_to_dim(graph_vec, len(text_vec))
            if tiled_graph and len(tiled_graph) == len(text_vec):
                hybrid = [(0.7 * tv + 0.3 * gv) for tv, gv in zip(text_vec, tiled_graph)]
            else:
                # Fallback to text only if tiling failed for some reason
                hybrid = text_vec

        elif isinstance(text_vec, list):
            # Text only
            hybrid = text_vec

        elif isinstance(graph_vec, list):
            # Graph only → tile to target_text_dim (e.g., 1536) so Pinecone accepts it
            hybrid = _tile_to_dim(graph_vec, target_text_dim)

        out[cid] = {
            "card_id": cid,
            "graph_embedding": graph_vec if isinstance(graph_vec, list) else None,
            "hybrid_embedding": hybrid if isinstance(hybrid, list) else None,
        }

    return {
        "mindmap_id": mm.get("mindmap_id"),
        "embeddings": out,
        "graph_stats": stats
    }

def main():
    try:
        raw = sys.stdin.read() or ""
        req = json.loads(raw) if raw.strip() else {}

        # Accept both single and batch shapes:
        # { mindmaps: [ ... ] }  or  { cards: ..., edges: ..., mindmap_id: ... }
        if "mindmaps" in req and isinstance(req["mindmaps"], list):
            payload_mindmaps = req["mindmaps"]
        else:
            # Treat whole payload as a single mindmap
            payload_mindmaps = [req]

        results = [process_mindmap(mm) for mm in payload_mindmaps]

        sys.stdout.write(json.dumps({"status": "success", "results": results}))
    except Exception as e:
        # Emit a structured error so the Node caller can show stderr
        sys.stdout.write(json.dumps({"status": "error", "message": str(e)}))
        sys.exit(1)

if __name__ == "__main__":
    main()
