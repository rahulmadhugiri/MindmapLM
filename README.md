# LLM Mindmap

A Next.js collaborative mind-mapping app with an AI assistant that can search, plan, and edit your canvas in multi-step “turns.”  
It combines real-time Firebase sync, Pinecone embeddings, graph-aware retrieval, and a ReAct-style planner that simulates changes on a shadow copy before committing them.

---

## Highlights

- Infinite canvas with smooth pan/zoom, overlap-aware placement, and animated neighbor-pushing.
- Realtime collaboration via Firestore (client + admin).
- **AI assistant (plan → simulate → commit)**
- Focus-biased retrieval (uses last 10 behavior events + live flags like `isVisible` / `isExpanded`).
- ReAct loop with a small toolset (`searchContext`, `getVisible`, `getGraph`, `simulate`, `commit`).
- Typed action plan (`create` / `edit` / `link` / `move` / `style` / `set_model`), with JSON or ACTIONS-DSL input.
- Shadow-state validator for graph, layout, and content sanity.
- Single atomic Firestore batch on success; idempotent via `turnId`.
- Vector search: OpenAI embeddings + Pinecone (with optional hybrid/graph signals).
- Graph awareness: Node2Vec / structural boosts for better routing.
- Behavior analytics: viewport changes, expands, moves, colors, model changes—logged to `behavior/` subcollection and used for retrieval biasing.

---

## Tech Stack

- **Frontend**: Next.js, React, D3-ish utilities for layout/paths, Tailwind-style CSS  
- **Backend**: Firebase (client SDK + Admin SDK), Pinecone  
- **AI**: OpenAI models (switchable), ReAct loop orchestration  
- **Python (optional)**: Node2Vec graph embedding pipeline  

---

## Key Paths

### Canvas & UI
- `src/app/page.js` – main app/canvas (drag, zoom, placement, dock, search bar)  
- `src/app/sidebar.tsx`, `src/app/EditableCard.jsx`, `src/components/*`  

### Persistence
- `src/lib/firebase.ts` (client)  
- `src/lib/serverFirebase.ts` (admin)  
- `src/lib/mindmaps.ts`, `src/lib/persist.ts`  
- `src/lib/persistBehavior.ts` (behavior logging + debounced flush)  

### AI & Retrieval
- `src/lib/llm.ts` (model calls), `src/lib/embeddings.ts`  
- `src/lib/retrieval.ts` (Pinecone queries, rankers)  
- `src/lib/graphEmbeddings.ts` (+ `python/node2vec_processor.py`)  
- `src/lib/pack.ts`, `src/lib/thoughtUtils.ts`  

### Assistant (new)
- `src/lib/assistant/planTypes.ts` – strict plan & op schema  
- `src/lib/assistant/focus.ts` – focus bias from behavior + live flags  
- `src/lib/assistant/router.ts` – model router (layout/synth/search)  
- `src/lib/assistant/prompt.ts` – planner prompts (JSON or ACTIONS DSL)  
- `src/lib/assistant/planCompiler.ts` – parse/validate/normalize plans  
- `src/lib/assistant/simulate.ts` – shadow simulation & diagnostics  
- `src/lib/assistant/commit.ts` – atomic Firestore batch + reembedding queue  
- `src/lib/assistant/llm.ts` – thin LLM wrapper for planner/repair calls  
- `src/app/api/assistant/answer/route.ts` – orchestrator (turn loop)  

### APIs
- `/api/generate` – legacy content generation per card  
- `/api/title` – auto title  
- `/api/graph-embeddings`, `/api/chat-ask` – aux endpoints  

---

## How the Assistant Works

### Focus & Retrieval
1. Pull last 10 behavior events + live card flags → compute per-card focus bias.  
2. Embed the user prompt → Pinecone query (scoped by `userId + mindmapId`) → re-rank hits:  
score = α·cosSim + β·focusBias + γ·graphBoost



### Plan (ReAct loop)
- LLM receives: prompt, ranked snippets (ids + short text), focus summary, budget caps.  
- Returns either:
- **JSON**:  
 ```json
 { "turnId": "...", "actions": [ { "op": "...", ... } ] }
 ```
- **ACTIONS DSL**:  
 ```
 create_card text="""...""" nearCardId=...
 ```

### Compile
- Parse → validate against `Op` types  
- Coalesce duplicate edits  
- Guard rails: caps, no self-links, dedupe edges, only known cardIds  

### Simulate
- Apply on deep copy: enforce layout (no overlaps, clamp to world)  
- Check graph validity & content sanity  
- If fail → send diagnostics for repair pass  

### Commit
- On success → single Firestore batch writes cards/edges/viewport & emits behavior events  
- Queue re-embeddings for changed nodes  

### UI Refresh
- Client reloads map state  
- Pan to newest/touched card, flash it  

---

## Environment Setup

Create `.env.local` from `.env.example` and set:

```bash
# OpenAI / Models
OPENAI_API_KEY=...

# Pinecone
USE_PINECONE=true
PINECONE_API_KEY=...
PINECONE_INDEX_URL=https://YOUR_INDEX_HOST/vectors  # base index URL, not /query

# Firebase Client
NEXT_PUBLIC_FIREBASE_API_KEY=...
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=...
NEXT_PUBLIC_FIREBASE_PROJECT_ID=...
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=...
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=...
NEXT_PUBLIC_FIREBASE_APP_ID=...

# Firebase Admin (serverFirebase.ts)
FIREBASE_PROJECT_ID=...
FIREBASE_CLIENT_EMAIL=...
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"

Note: Pinecone REST endpoints differ for query vs vectors/upsert. The code appends those internally, so set PINECONE_INDEX_URL to the base index URL.

## Scripts

pnpm dev     # run Next dev server
pnpm build   # build
pnpm start   # start production
pnpm test    # integration / quick checks (if configured)

