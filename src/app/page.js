"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import { Plus, Search, Trash, Layers, Sparkles, Check, ArrowUp } from "lucide-react";
import EditableCard from "./EditableCard";
import { loadMap, saveMapDebounced } from "@/lib/persist";
import Sidebar from "./sidebar";
import { auth } from "@/lib/firebase";
import { onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInAnonymously, signOut } from "firebase/auth";
import { createMindmap, listMindmaps, renameMindmap, deleteMindmap } from "@/lib/mindmaps";
import { renderMarkdown } from "@/lib/md";
import { makeThoughts } from "@/lib/thoughtUtils";
import { createHoverController } from "@/lib/hoverController";
import {
  scheduleBehaviorPatchDebounced,
  queueBehaviorEvent,
  flushBehaviorEventsNow,
  attachBehaviorFlushListeners,
  applyBehaviorPatchLocal,
  getLatestBehaviorEvents
} from "@/lib/persistBehavior";
import dynamic from "next/dynamic";

// ✅ Constants for safe zone collision detection
const CARD_W = 450; // GRAPH_CARD_W
const CARD_H = 300; // GRAPH_CARD_H
const SAFE_ZONE = 20; // pixels of safe space around each card

// Helper functions for overlap detection
function rect(c) {
  return { x: c.x, y: c.y, w: c.w || CARD_W, h: c.h || CARD_H };
}
// DOM-based overlap detection using actual rendered elements
function domRectsOverlap(expandedEl, otherEl) {
  if (!expandedEl || !otherEl) return false;
  const a = expandedEl.getBoundingClientRect();
  const b = otherEl.getBoundingClientRect();
  return !(
    a.right <= b.left ||
    a.left >= b.right ||
    a.bottom <= b.top ||
    a.top >= b.bottom
  );
}



// Graph utilities
import {
  proposeSlot,
  placeWithoutOverlap,
  cardRect,
  intersects,
  CARD_W as GRAPH_CARD_W,
  CARD_H as GRAPH_CARD_H,
  oppositeSide,
  WORLD_W,
  WORLD_H,
  clampRect,
  pathBetweenRects
} from "./graph";



// Sidebar width constants
const SIDEBAR_OPEN_W = 240;
const SIDEBAR_CLOSED_W = 50;

// ✅ Home position helper - ensures every card has a home position
function withHome(c) {
  return { ...c, homeX: c.homeX ?? c.x, homeY: c.homeY ?? c.y };
}



export default function Home() {

// at top-level in Home
const expandLocksRef = useRef(new Set()); // ids of cards with an open menu

const lockExpand = useCallback((id) => {
  expandLocksRef.current.add(String(id));
}, []);

const unlockExpand = useCallback((id) => {
  expandLocksRef.current.delete(String(id));
}, []);


  // Hover controller ref
  const hoverCtlRef = useRef(null);
  // Track which card owns the current expand push
  const expandedOwnerRef = useRef(null);
  // ids the user dragged during this expand cycle
  const userMovedRef = useRef(new Set());


  // modes for the bar
const [barMode, setBarMode] = useState("search");
const [inputValue, setInputValue] = useState(""); // Track input value for send button

// tiny menu state
const [dockMenuOpen, setDockMenuOpen] = useState(false);
const plusBtnRef = useRef(null);
const barRef = useRef(null); // <— new
const [dockMenuPos, setDockMenuPos] = useState({ top: 0, left: 0 });

const ONE_LINE = 22;          // must match CSS line-height
const V_PAD    = 12;          // CSS vertical padding total (6px top + 6px bottom)
const MAX_H    = ONE_LINE * 4 + V_PAD;

// --- Smooth animation engine (spring to a target) ---
const SPRING_K = 0.12;     // spring strength (higher = snappier)
const DAMPING  = 0.18;     // velocity damping (higher = less overshoot)
const ANIM_EPS = 0.4;      // stop threshold (pixels)
const COMMIT_MS = 16;      // throttle React commits (~60fps)

// Per-card animation state: id -> { x, y, tx, ty, vx, vy, active }
const animRef = useRef(new Map());
const animRunningRef = useRef(false);
const lastCommitAtRef = useRef(0);

function ensureAnimState(id, seedX, seedY) {
  const m = animRef.current;
  let s = m.get(id);
  if (!s) {
    s = { x: seedX, y: seedY, tx: seedX, ty: seedY, vx: 0, vy: 0, active: false };
    m.set(id, s);
  }
  return s;
}

function animateTo(id, targetX, targetY, seed) {
  const s = ensureAnimState(id, seed?.x ?? targetX, seed?.y ?? targetY);
  s.tx = targetX; s.ty = targetY; s.active = true;
  if (!animRunningRef.current) startAnimLoop();
}

function startAnimLoop() {
  animRunningRef.current = true;
  let raf;
  const step = () => {
    const m = animRef.current;
    let anyActive = false;
    m.forEach((s) => {
      if (!s.active) return;
      // spring forces
      const ax = (s.tx - s.x) * SPRING_K - s.vx * DAMPING;
      const ay = (s.ty - s.y) * SPRING_K - s.vy * DAMPING;
      s.vx += ax; s.vy += ay;
      s.x  += s.vx; s.y  += s.vy;

      // stop when close and slow
      const close = Math.hypot(s.tx - s.x, s.ty - s.y) < ANIM_EPS;
      const slow  = Math.hypot(s.vx, s.vy) < 0.05;
      if (close && slow) {
        s.x = s.tx; s.y = s.ty; s.vx = s.vy = 0; s.active = false;
      } else {
        anyActive = true;
      }
    });

    // Throttle react state commits
    const now = performance.now();
    if (now - lastCommitAtRef.current >= COMMIT_MS) {
      // ⚠️ Don't update positions if user is actively dragging
      if (!isDraggingRef.current) {
        setCards(prev => prev.map(c => {
          const s = animRef.current.get(c.id);
          if (s && (s.active || (Math.abs(c.x - s.x) > 0.01 || Math.abs(c.y - s.y) > 0.01))) {
            return { ...c, x: s.x, y: s.y };
          }
          return c;
        }));
      }
      lastCommitAtRef.current = now;
    }

    if (anyActive) {
      raf = requestAnimationFrame(step);
    } else {
      animRunningRef.current = false;
      // optional: cleanup finished states to avoid growth
      // animRef.current.clear();
    }
  };
  requestAnimationFrame(step);
}

// --- Rect helpers (with SAFE ZONES applied) ---
function rectWithSafe(c) {
  const w = (c.w || CARD_W), h = (c.h || CARD_H);
  return { x: c.x - SAFE_ZONE, y: c.y - SAFE_ZONE, w: w + SAFE_ZONE*2, h: h + SAFE_ZONE*2 };
}

// Minimal Translation Vector to separate two AABBs (safe-rect to safe-rect)
function mtv(a, b) {
  const aR = { L:a.x, R:a.x+a.w, T:a.y, B:a.y+a.h };
  const bR = { L:b.x, R:b.x+b.w, T:b.y, B:b.y+b.h };
  const overlapX = Math.min(aR.R, bR.R) - Math.max(aR.L, bR.L);
  const overlapY = Math.min(aR.B, bR.B) - Math.max(aR.T, bR.T);
  if (overlapX <= 0 || overlapY <= 0) return { dx:0, dy:0 }; // no overlap

  // push along the smaller overlap (shortest way out)
  if (overlapX < overlapY) {
    // decide left or right
    const aCx = a.x + a.w/2, bCx = b.x + b.w/2;
    const dir = (bCx >= aCx) ? 1 : -1;
    return { dx: overlapX * dir, dy: 0 };
  } else {
    const aCy = a.y + a.h/2, bCy = b.y + b.h/2;
    const dir = (bCy >= aCy) ? 1 : -1;
    return { dx: 0, dy: overlapY * dir };
  }
}

function clampToWorld(x, y, w, h) {
  const r = clampRect({ x, y, w, h });
  return { x: r.x, y: r.y };
}

// Utility: pick an ejection side for "other" based on where it sits relative to base
function sideFromVector(baseR, otherR) {
  const bx = baseR.x + baseR.w / 2;
  const by = baseR.y + baseR.h / 2;
  const ox = otherR.x + otherR.w / 2;
  const oy = otherR.y + otherR.h / 2;
  const dx = ox - bx;
  const dy = oy - by;
  if (Math.abs(dx) > Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "bottom" : "top";
}





const onHoverExpand = useCallback((id, expandedHeight) => {
  // mark which card is expanded
  setExpandedId(String(id));
  // grow only the hovered card
  setCards(prev => prev.map(c => c.id === id ? { ...c, h: expandedHeight } : c));
}, []);

const handleTogglePin = useCallback((id, nextPinned, expandedHeight) => {
  setCards(prev =>
    prev.map(c => {
      if (c.id !== id) return c;
      return nextPinned
        ? { ...c, pinned: true, h: expandedHeight }  // force open
        : { ...c, pinned: false };                   // back to normal
    })
  );

  if (nextPinned) {
    setExpandedId(String(id));   // keep it the active expanded card
  } else {
    setExpandedId(prev => (prev === String(id) ? null : prev));
  }
}, []);

const onHoverCollapse = useCallback((id) => {
  // if this card has a menu lock, ignore collapse (keep your existing lock if you use it)
  // if (expandLocksRef.current.has(String(id))) return;

  // collapse just this card
  setCards(prev =>
    prev.map(c => {
      if (c.id !== id) return c;
      if (c.pinned) return c;    // 👈 do NOT collapse if pinned
      return { ...c, h: 300 };
    })
  );
  setExpandedId(prev => (prev === String(id) ? null : prev));
}, []);




const resizeSearch = (el) => {
  if (!el) return;
  el.style.height = "0px";                        // reset to measure correctly
  const h = Math.min(el.scrollHeight, MAX_H);     // cap at 2 lines
  el.style.height = h + "px";
  const wrapper = el.closest(".dock-search");
  if (wrapper) {
    const isMulti = h > ONE_LINE + V_PAD;
    wrapper.setAttribute("data-multi", isMulti ? "1" : "0");
  }
};

const handleSearchInput = (e) => {
  resizeSearch(e.currentTarget);
  setInputValue(e.target.value);
};

useEffect(() => {
  if (searchRef.current) resizeSearch(searchRef.current);
}, [inputValue]);

const [pendingJob, setPendingJob] = useState(null);
const [thoughts, setThoughts] = useState([]);
const [thoughtIdx, setThoughtIdx] = useState(0);
const [rotator, setRotator] = useState(null);
const DEBUG_PENDING = false; // flip to false when done tweaking


  const [settingsOpen, setSettingsOpen] = useState(false);  // <-- NEW
  const PLACEHOLDER_TITLES = new Set(["", "untitled", "mindmap", "new mindmap", "Mindmap"]);
const isPlaceholderTitle = (t) =>
  !t || PLACEHOLDER_TITLES.has(String(t).trim().toLowerCase());
  
  // ---------- constants ----------
  const initialW = GRAPH_CARD_W;
  const initialH = GRAPH_CARD_H;
  const MIN_SCALE = 0.5;
  const MAX_SCALE = 5;

  // ---------- state (declare BEFORE any effect that uses them) ----------
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mindmapTitle, setMindmapTitle] = useState("");
  const [activeMapId, setActiveMapId] = useState(null);
  const [maps, setMaps] = useState([]);

  // ----- auth state -----
  const [user, setUser] = useState(auth.currentUser);
  const [authReady, setAuthReady] = useState(false);
  
  // ----- delete confirmation state -----
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteErr, setDeleteErr] = useState(null);

  // ----- chat state -----
  const [chatLog, setChatLog] = useState([]); // {role: 'user'|'ai', text: string}
  const [highlightId, setHighlightId] = useState(null);

  const transformElRef = useRef(null);

  const SettingsModal = dynamic(() => import("@/components/SettingsModal"), { ssr: false });

// whether we’re doing a programmatic pan (adds a CSS class)
const [panAnimating, setPanAnimating] = useState(false);

// guard to cancel highlight timer if user interrupts
const panCancelRef = useRef(() => {});

function pressPage() {
  const root = document.querySelector(".app");
  if (!root) return;
  root.classList.remove("is-pressing"); // reset if already playing
  void root.offsetWidth;                // reflow to restart animation
  root.classList.add("is-pressing");
  // auto-clean so the class doesn’t stick if someone inspects DOM
  window.setTimeout(() => root.classList.remove("is-pressing"), 520);
}


function panToCardCenterSmooth(cardId, after) {
  const el = transformElRef.current;
  if (!el || !canvasRef.current) return;

  // compute target camera position
  const card = cards.find(c => String(c.id) === String(cardId));
  if (!card) return;

  const rect = canvasRef.current.getBoundingClientRect();
  const centerX = rect.width / 2;
  const centerY = rect.height / 2;

  const w = card.w ?? GRAPH_CARD_W;
  const h = card.h ?? GRAPH_CARD_H;
  const worldCX = card.x + w / 2;
  const worldCY = card.y + h / 2;

  // enable the CSS transition class for the glide
  setPanAnimating(true);

  // set the new transform; CSS will animate it
  trackedSetTransform(prev => ({
    ...prev,
    x: centerX - worldCX * prev.scale,
    y: centerY - worldCY * prev.scale,
  }));

  // clean up: if user scrolls/drags during the animation, cancel afterward callback
  const cancelAfter = () => {};
  panCancelRef.current = cancelAfter;

  // when transition finishes, wait 500ms, then run `after`
  const onEnd = (e) => {
    if (e.propertyName !== "transform") return;
    el.removeEventListener("transitionend", onEnd);
    setPanAnimating(false);

    // slight delay so the camera "settles"
    const t = setTimeout(() => {
      if (panCancelRef.current !== cancelAfter) return; // was cancelled by new motion
      after?.();
    }, 500);

    // if something cancels later, clear the timeout
    panCancelRef.current = () => clearTimeout(t);
  };

  el.addEventListener("transitionend", onEnd, { once: true });
}



// trigger a one-time outline animation
function flashCard(cardId) {
  setHighlightId(String(cardId));
  // clear highlight after animation time (~1.2s)
  setTimeout(() => setHighlightId(null), 1300);
}

  async function signInGoogle() { await signInWithPopup(auth, new GoogleAuthProvider()); }
  async function signInGuest()  { await signInAnonymously(auth); }

  async function generateText(prompt, signal) {
    const uid = auth.currentUser?.uid || null;
    const mapId = activeMapId || null;
  
    if (!activeMapId) await ensureMapExistsForFirstSubmit(prompt);
    await generateTitleIfNeeded(prompt);
  
    const model = cards[0]?.model ?? "gpt-5";
    const knownNodes = cards
      .map(c => ({ id: String(c.id), text: ((c.text || "") + (c.answer ? "\n" + c.answer : "")).trim() }))
      .filter(n => n.text.length > 0);
  
    const r = await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({ prompt, model, knownNodes, newNodeId: "preview", userId: uid, mindmapId: mapId }),
    });
    const json = await r.json();
    if (!r.ok) throw new Error(json.error || "LLM error");
    return json.text;
  }
  
  
  async function signOutNow() {
    // First clear all current data to prevent data leakage between accounts
    setActiveMapId(null);
    setMindmapTitle("");
    setMaps([]);
    setCards([{
      id: Date.now(),
      x: 600, y: 300, text: "", answer: "", loading: false, model: "gpt-5",
      w: initialW, h: initialH,
    }]);
    setEdges([]);
    if (typeof window !== "undefined") {
      trackedSetTransform({
        x: window.innerWidth / 2 - 750,
        y: window.innerHeight / 2 - 400,
        scale: 1,
      });
    }
    
    // Now sign out
    await signOut(auth);
  }



  // Shift the dock by half the "extra" width only when open
  const dockShiftPx = (sidebarCollapsed ? SIDEBAR_CLOSED_W : SIDEBAR_OPEN_W) - SIDEBAR_CLOSED_W;
  const dockShift = `${dockShiftPx / 2}px`;
  const sidebarW = sidebarCollapsed ? SIDEBAR_CLOSED_W : SIDEBAR_OPEN_W;

  // ---------- refs ----------
  const canvasRef = useRef(null);
  const searchRef = useRef(null);
  const chatInputRef = useRef(null);
  const isDraggingRef = useRef(false);
  const draggedCardRef = useRef(null);
  const lastPanPositionRef = useRef({ x: 0, y: 0 });
  // Store refs for all cards to access DOM elements directly
  const refsMap = useRef({});
  const initialTouchDistanceRef = useRef(null);
  const isPanningRef = useRef(false);


  // ---------- state (declare BEFORE any effect that uses them) ----------
  const [isLoaded, setIsLoaded] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  const [cards, setCards] = useState([]);
  const [edges, setEdges] = useState([]);
  const [editingId, setEditingId] = useState(null);
  // Which card is expanded right now?
  const [expandedId, setExpandedId] = useState(null);

  const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });
  const prevTransformRef = useRef({ x: 0, y: 0, scale: 1 });

  // Track viewport changes (zoom/pan)
  const trackedSetTransform = useCallback((newTransform) => {
    const prev = prevTransformRef.current;
    const hasZoom = Math.abs(newTransform.scale - prev.scale) > 0.01;
    const hasPan = Math.abs(newTransform.x - prev.x) > 1 || Math.abs(newTransform.y - prev.y) > 1;

    setTransform(newTransform);
    prevTransformRef.current = newTransform;

    // Track zoom
    if (user && activeMapId && hasZoom) {
      queueBehaviorEvent(user.uid, activeMapId, {
        type: "zoom",
        meta: {
          old_scale: prev.scale,
          new_scale: newTransform.scale,
          zoom_factor: newTransform.scale / prev.scale
        }
      });
    }

    // Track pan
    if (user && activeMapId && hasPan) {
      queueBehaviorEvent(user.uid, activeMapId, {
        type: "pan",
        meta: {
          old_position: { x: prev.x, y: prev.y },
          new_position: { x: newTransform.x, y: newTransform.y },
          pan_distance: Math.sqrt(
            Math.pow(newTransform.x - prev.x, 2) +
            Math.pow(newTransform.y - prev.y, 2)
          )
        }
      });
    }
  }, [user, activeMapId]);

  const [searching, setSearching] = useState(false);
  const [chatting, setChatting] = useState(false);

  const loadedFromCloudRef = useRef(false);

  const handleCreateNewMap = async () => {
    if (!user) return;
    pressPage();                 // <— press immediately on click

  
    // center the viewport a bit
    const centeredX = typeof window !== "undefined" ? window.innerWidth / 2 - 750 : 0;
    const centeredY = typeof window !== "undefined" ? window.innerHeight / 2 - 400 : 0;
  
    const seed = {
      viewport: { x: centeredX, y: centeredY, scale: 1 },
      cards: [
      ],
      edges: [],
      model: "gpt-5",
    };
  
    const title = "Mindmap";
    const newId = await createMindmap(user.uid, title, seed);
  
    // refresh list and select the new map
    const items = await listMindmaps(user.uid);
    setMaps(items);
    setActiveMapId(newId);
  
    // sync canvas state immediately
    setMindmapTitle("");
    setCards(seed.cards);
    setEdges(seed.edges);
    trackedSetTransform(seed.viewport);
  };
  


  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // ---------- load maps on auth ----------
useEffect(() => {
  if (!user) {
    setMaps([]);
    setActiveMapId(null);
    return;
  }
  (async () => {
    const items = await listMindmaps(user.uid);
    setMaps(items);
    setActiveMapId(items[0]?.id ?? null);
  })();
}, [user]);

  

  // ---------- Hover Controller Setup ----------
  useEffect(() => {
    // Create with your existing callbacks — do NOT change your onHoverExpand/Collapse bodies.
    hoverCtlRef.current = createHoverController({
      onHoverExpand,     // you already defined these
      onHoverCollapse,   // you already defined these
      // Optional fine-tuning:
      enterDelayMs: 90,   // was 60 - small increase reduces flicker-y micro-exits
      leaveDelayMs: 160,  // was 120 - gives grace window for moving to buttons
      verifyEveryMs: 300,
    });
    hoverCtlRef.current.start();
    return () => {
      hoverCtlRef.current && hoverCtlRef.current.stop();
    };
  }, []); // empty deps – create exactly once

  // ---------- load selected map ----------
  useEffect(() => {
    if (!user || !activeMapId) return;

    (async () => {
      const data = await loadMap(user.uid, activeMapId).catch(() => null);
      if (data) {
        setMindmapTitle(data.title ?? "");
        if (Array.isArray(data.cards)) {
          const loadedCards = data.cards.map(withHome);
          setCards(loadedCards);
        }
        Array.isArray(data.edges) && setEdges(data.edges);
        data.viewport && setTransform(data.viewport);
      } else {
        if (typeof window !== "undefined") {
          trackedSetTransform({
            x: window.innerWidth / 2 - 750,
            y: window.innerHeight / 2 - 400,
            scale: 1,
          });
        }
      }
      setHydrated(true);
      setTimeout(() => setIsLoaded(true), 100);
    })();
  }, [user, activeMapId]);

  // ---------- attach behavior flush listeners ----------
  useEffect(() => {
    if (!user || !activeMapId) return;
    const detach = attachBehaviorFlushListeners(user.uid, activeMapId);
    return () => {
      detach?.();
      flushBehaviorEventsNow(user.uid, activeMapId).catch(()=>{});
    };
  }, [user?.uid, activeMapId]);

  // a stable getter so debounce writes always see fresh cards
  const getCardsSnapshot = useCallback(() => cards, [cards]);

  // DEV: Optional seed function to make the behavior collection appear immediately
  // Uncomment and call this once to initialize the collection
  /*
  const seedBehavior = async (uid, mapId) => {
    try {
      const { doc, setDoc, serverTimestamp } = await import("firebase/firestore");
      const { db } = await import("@/lib/firebase");
      const dummyRef = doc(db, "users", uid, "mindmaps", mapId, "behavior", "init");
      await setDoc(dummyRef, {
        type: "collection_init",
        at: serverTimestamp(),
        meta: { purpose: "Initialize behavior collection" }
      }, { merge: true });
      console.log("✓ seeded behavior collection");
    } catch (err) {
      console.error("✗ seed failed:", err);
    }
  };
  */
  

  // ---------- save whenever things change (after hydration) ----------
  useEffect(() => {
    const user = auth.currentUser;
    if (!hydrated || !user || !activeMapId) return;
    
    saveMapDebounced(user.uid, activeMapId, {
      viewport: transform,
      cards,
      edges,
      title: mindmapTitle,
    });
  }, [hydrated, transform, cards, edges, mindmapTitle, activeMapId]);


  async function generateTitleIfNeeded(seedText) {
    if (!isPlaceholderTitle(mindmapTitle)) return;
  
    try {
      const knownNodes = cards
        .map(c => ((c.text || "") + (c.answer ? "\n" + c.answer : "")).trim())
        .filter(Boolean)
        .slice(0, 8);
  
      const r = await fetch("/api/title", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          seed: seedText,
          context: knownNodes,
          maxWords: 5,
          model: (cards[0]?.model ?? "gpt-5"),
        }),
      });
      const json = await r.json();
      if (!r.ok) throw new Error(json.error || "title error");
  
      const newTitle = (json.title || "").trim();
      if (!newTitle) return;
  
      setMindmapTitle(newTitle);
  
      // Update Firestore doc + local list so the sidebar reflects the new title
      if (auth.currentUser && activeMapId) {
        await renameMindmap(auth.currentUser.uid, activeMapId, newTitle);
        setMaps(prev => prev.map(m => (m.id === activeMapId ? { ...m, title: newTitle } : m)));
      }
    } catch (e) {
      console.warn("Title generation failed:", e);
    }
  }

  useEffect(() => {
    if (!dockMenuOpen) return;
    const onDown = (e) => {
      const menu = document.getElementById("dock-plus-menu");
      if (!menu) return setDockMenuOpen(false);
      if (!menu.contains(e.target) && !plusBtnRef.current?.contains(e.target)) {
        setDockMenuOpen(false);
      }
    };
    const onKey = (e) => e.key === "Escape" && setDockMenuOpen(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [dockMenuOpen]);
  
  

  async function ensureMapExistsForFirstSubmit(seedText) {
    const u = auth.currentUser;
    if (!u) return;
    if (activeMapId) return;
  
    // 1) Create the doc immediately with a placeholder title
    const newId = await createMindmap(u.uid, "Mindmap", {
      cards,
      edges,
      viewport: transform,
      model: cards[0]?.model ?? "gpt-5",
    });
    setActiveMapId(newId);
  
    // 2) Keep local state "empty" so generator runs
    setMindmapTitle("");
  
    // 3) Now generate + rename (works because activeMapId is set)
    await generateTitleIfNeeded(seedText);
  }
  
  async function onDeleteActive() {
    if (!user || !activeMapId || deleting) return;
    setDeleting(true);
    setDeleteErr(null);
    try {
      await deleteMindmap(user.uid, activeMapId);

      // refresh list
      const items = await listMindmaps(user.uid);
      setMaps(items);

      // pick next map if any
      const nextId = items[0]?.id ?? null;
      setActiveMapId(nextId);

      // if none left, reset canvas state
      if (!nextId) {
        setMindmapTitle("");
        setEdges([]);
        setCards([{
          id: Date.now(),
          x: 600, y: 300, text: "", answer: "", loading: false, model: "gpt-5",
          w: GRAPH_CARD_W, h: GRAPH_CARD_H,
        }]);
        if (typeof window !== "undefined") {
          trackedSetTransform({
            x: window.innerWidth / 2 - 750,
            y: window.innerHeight / 2 - 400,
            scale: 1,
          });
        }
      }
    } catch (e) {
      console.error(e);
      setDeleteErr(e?.message || "Delete failed");
    } finally {
      setDeleting(false);
      setConfirmOpen(false);
    }
  }
  

  // All legacy useEffect blocks that used MINDMAP_ID have been removed
  // The new activeMapId-based system handles loading and saving now


  // ---------- search panel focus/escape ----------
  useEffect(() => {
    if (searching && searchRef.current) searchRef.current.focus();
    const onKey = (e) => { if (e.key === "Escape") setSearching(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [searching]);
  
  // ---------- confirm dialog escape ----------
  useEffect(() => {
    if (!confirmOpen) return;
    const onKey = (e) => e.key === "Escape" && setConfirmOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmOpen]);

  // ---------- chat panel focus/escape ----------
  useEffect(() => {
    if (chatting && chatInputRef.current) chatInputRef.current.focus();
    const onKey = (e) => { if (e.key === "Escape") setChatting(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chatting]);

  // ---------- handlers ----------
  const openSearch = () => setSearching(true);
  const closeSearch = () => setSearching(false);
  const openChat = () => { setChatting(true); setSearching(false); };
  const closeChat = () => setChatting(false);

  function startThinkingCycle(prompt) {
    const t = makeThoughts(prompt);
    setThoughts(t);
    setThoughtIdx(0);
  
    // cleanup any old rotator
    if (rotator) clearInterval(rotator);
  
    // find the shimmer element
    const el = document.querySelector(".pending-shine");
    if (!el) return;
  
    let idx = 0;
    const sweepMs = 1500;
    const pauseMs = 1500;
    const changeOffset = sweepMs + pauseMs / 2; // halfway into pause
  
    function updatePhrase() {
      idx = (idx + 1) % t.length;
      setThoughtIdx(idx);
    }
  
    // schedule phrase change each cycle
    function onCycleStart() {
      setTimeout(updatePhrase, changeOffset);
    }
  
    el.addEventListener("animationstart", onCycleStart, { once: true });
    el.addEventListener("animationiteration", onCycleStart);
  
    // keep ref so we can clean up
    setRotator(() => {
      return () => {
        el.removeEventListener("animationiteration", onCycleStart);
      };
    });
  }

  function toggleDockMenu() {
    const btn = plusBtnRef.current;
    if (!btn) {
      setDockMenuOpen(v => !v);
      return;
    }
  
    setDockMenuOpen(v => !v);
  }
  
  
  
  
  function stopThinkingCycle() {
    if (rotator) rotator(); // cleanup
    setRotator(null);
    setThoughts([]);
    setThoughtIdx(0);
  }
  

  const onSearch = async (e) => {
    e?.preventDefault();
    if (pendingJob) return;                      // already running
  
    const q = inputValue.trim() || searchRef.current?.value?.trim();
    if (!q) return;
    
    // Clear the input after sending
    setInputValue("");
  
    // Start thinking cycle with the query
    startThinkingCycle(q);
  
    // show loader in the search bar
    const ac = new AbortController();
    setPendingJob({ label: "Thinking…", abort: ac });
    searchRef.current.blur();                    // optional: blur input
  
    try {
      // 🎯 USE ASSISTANT API FOR INTELLIGENT BEHAVIOR
      console.log("🔍 Search using intelligent assistant...");
      
      const user = auth.currentUser;
      if (!user || !activeMapId) {
        throw new Error("No user or active mindmap for search");
      }

      // Call the new assistant API
      const response = await fetch("/api/assistant/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ac.signal,
        body: JSON.stringify({
          userId: user.uid,
          mindmapId: activeMapId,
          prompt: q,
          topK: 8
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || `Assistant failed with status ${response.status}`);
      }

      const result = await response.json();
      console.log("🎯 Search assistant response:", result);
      // Log raw LLM output from debug field
      if (result.debug?.rawLLMOutput) {
        console.log("DEBUG: Initial LLM raw response (client):\n", result.debug.rawLLMOutput);
      }
      if (result.debug?.repairLLMOutput && result.debug.repairLLMOutput !== "N/A") {
        console.log("DEBUG: Repair LLM raw response (client):\n", result.debug.repairLLMOutput);
      }

      if (result.success) {
        console.log(`✅ Search assistant: ${result.summary}`);
        if (searchRef.current) searchRef.current.value = "";
        
        // 🔄 RELOAD DATA TO SHOW NEW CARDS
        console.log("🔄 Reloading mindmap to show assistant changes...");
        const user = auth.currentUser;
        if (user && activeMapId) {
          const updatedData = await loadMap(user.uid, activeMapId).catch(() => null);
          if (updatedData) {
            console.log(`📊 Loaded ${updatedData.cards.length} cards after assistant update`);
            
            // Debug log to inspect card contents 
            if (updatedData.cards.length > 0) {
              console.log("First card content:", {
                id: updatedData.cards[0].id,
                text: updatedData.cards[0].text,
                answer: updatedData.cards[0].answer,
                hasText: !!updatedData.cards[0].text,
                hasAnswer: !!updatedData.cards[0].answer,
                textLength: updatedData.cards[0].text?.length,
                answerLength: updatedData.cards[0].answer?.length,
              });
            }
            
            setCards(updatedData.cards);
            setEdges(updatedData.edges);
            
            // Pan to the newest card if it exists
            const newestCard = updatedData.cards
              .filter(c => c.isNew)
              .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
            
            if (newestCard) {
              setTimeout(() => {
                panToCardCenterSmooth(newestCard.id, () => flashCard(newestCard.id));
              }, 500);
            }
          }
        }
        
        // Generate title if needed
        await generateTitleIfNeeded(q);
      } else {
        throw new Error("Assistant returned unsuccessful result");
      }
    } catch (err) {
      console.error("🚨 SEARCH ASSISTANT FAILED:", err);
      
      // Fallback to old method if assistant fails
      try {
        console.log("🔄 Falling back to old search method...");
        const text = await generateText(q, ac.signal);

        // compute world center
        const rect = canvasRef.current.getBoundingClientRect();
        const worldX = (rect.width  / 2 - transform.x) / transform.scale;
        const worldY = (rect.height / 2 - transform.y) / transform.scale;

        // create the card *after* we have the result
        const id = Date.now();
        const model = cards[0]?.model ?? "gpt-5";
        setCards(prev => prev.concat([{
          id,
          x: worldX - GRAPH_CARD_W/2,
          y: worldY - GRAPH_CARD_H/2,
          w: GRAPH_CARD_W,
          h: GRAPH_CARD_H,
          text: q,                 // keep for context; not rendered
          answer: text,            // final output
          loading: false,
          model,
          isNew: true,
        }]));

        // Track card creation
        if (user && activeMapId) {
          queueBehaviorEvent(user.uid, activeMapId, {
            type: "create",
            cardId: String(id),
            meta: {
              position: { x: worldX - GRAPH_CARD_W/2, y: worldY - GRAPH_CARD_H/2 },
              model: model,
              trigger: "search"
            }
          });
        }
        if (searchRef.current) searchRef.current.value = "";
        setTimeout(() => setCards(cs => cs.map(c => c.id === id ? { ...c, isNew: false } : c)), 300);

        // optional: pan + flash
        panToCardCenterSmooth(id, () => flashCard(id));
        
      } catch (fallbackErr) {
        if (fallbackErr.name !== "AbortError") {
          // show a small error pulse in the bar
          setPendingJob({ label: `⚠️ ${fallbackErr.message}`, abort: null });
          setTimeout(() => setPendingJob(null), 1600);
          alert(`Error: ${fallbackErr.message}`);
        }
      }
    } finally {
      if (!pendingJob?.abort || !pendingJob.abort.signal.aborted) {
        setPendingJob(null);     // hide loader, bar ready for next input
        stopThinkingCycle();     // stop the thinking cycle
      }
    }
  };
  


  const onSendChat = async (e) => {
    e.preventDefault();
    const q = chatInputRef.current?.value?.trim();
    if (!q) return;
    
    const user = auth.currentUser;
    if (!user || !activeMapId) {
      console.error("No user or active mindmap for assistant");
      return;
    }
    
    // Clear the chat input and close chat immediately for better UX
    if (chatInputRef.current) chatInputRef.current.value = "";
    closeChat();
    
    try {
      console.log("Calling graph-aware assistant...");
      
      // Call the new assistant API
      const response = await fetch("/api/assistant/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: user.uid,
          mindmapId: activeMapId,
          prompt: q,
          topK: 8
        }),
      });
      
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || `Assistant failed with status ${response.status}`);
      }
      
      const result = await response.json();
      console.log("Assistant response:", result);
      
      // Show success feedback
      if (result.success) {
        const summary = result.summary || `Applied ${result.appliedActions} actions`;
        console.log(`✅ Assistant: ${summary}`);
        
        // 🔄 RELOAD DATA TO SHOW NEW CARDS
        console.log("🔄 Reloading mindmap to show assistant changes...");
        const updatedData = await loadMap(user.uid, activeMapId).catch(() => null);
        if (updatedData) {
          console.log(`📊 Loaded ${updatedData.cards.length} cards after assistant update`);
          setCards(updatedData.cards);
          setEdges(updatedData.edges);
          
          // Pan to the newest card if it exists
          const newestCard = updatedData.cards
            .filter(c => c.isNew)
            .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
          
          if (newestCard) {
            setTimeout(() => {
              panToCardCenterSmooth(newestCard.id, () => flashCard(newestCard.id));
            }, 500);
          }
        }
      }
      
    } catch (error) {
      console.error("🚨 ASSISTANT FAILED:", error);
      console.error("Full error details:", error.message);
      console.error("This is why you're getting separate cards instead of smart updates!");
      
      // Show user what went wrong
      alert(`Assistant failed: ${error.message}\n\nFalling back to basic card creation. Check console for details.`);
      
      // Fallback to the old LLM flow for basic card generation
      console.log("🔄 Falling back to traditional card creation...");
      
      const newCardId = Date.now();
      const centerX = window.innerWidth / 2;
      const centerY = window.innerHeight / 2;
      
      // Create a new card at the center of the viewport
      const worldX = (centerX - transform.x) / transform.scale;
      const worldY = (centerY - transform.y) / transform.scale;
      
      // Add the new card to the canvas
      setCards(prev => [...prev, withHome({
        id: newCardId,
        x: worldX - GRAPH_CARD_W/2,
        y: worldY - GRAPH_CARD_H/2,
        w: GRAPH_CARD_W,
        h: GRAPH_CARD_H,
        text: q, // Store the prompt in text field
        answer: "",
        loading: true,
        model: cards[0]?.model ?? "gpt-5",
        isNew: true
      })]);
      
      // Use the traditional LLM flow as fallback
      await runCardLLM(newCardId, q);
      
      // After a brief delay, mark the card as no longer new
      setTimeout(() => {
        setCards(cards => cards.map(c => (c.id === newCardId ? { ...c, isNew: false } : c)));
      }, 300);
    }
  };
  

  // Run LLM for a card
  async function runCardLLM(cardId, prompt) {
    const uid = auth.currentUser?.uid || null;
    const mapId = activeMapId || null;
    
    // Ensure we have a map and kick off title generation if needed
    if (!activeMapId) await ensureMapExistsForFirstSubmit(prompt);
    await generateTitleIfNeeded(prompt); // <-- await this

    setCards(prev => prev.map(c => (c.id === cardId ? { ...c, loading: true, answer: "" } : c)));

    try {
      const currentCard = cards.find(c => c.id === cardId);
      const model = currentCard?.model;

      const knownNodes = cards
        .map(c => ({
          id: String(c.id),
          text: ((c.text || "") + (c.answer ? "\n" + c.answer : "")).trim()
        }))
        .filter(n => n.text.length > 0);

      const r = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          model,
          knownNodes,
          newNodeId: String(cardId),
          userId: uid,
          mindmapId: mapId,
        }),
      });
      const json = await r.json();
      if (!r.ok) throw new Error(json.error || "LLM error");

      setCards(prev => prev.map(c => (c.id === cardId ? { ...c, answer: json.text, loading: false } : c)));
    } catch (err) {
      setCards(prev => prev.map(c => (c.id === cardId ? { ...c, answer: `⚠️ ${err.message}`, loading: false } : c)));
    }
  }

  function deleteCard(cardId) {
    const cardToDelete = cards.find(c => c.id === cardId);

    setCards(prev => prev.map(c => (c.id === cardId ? { ...c, removing: true } : c)));
    setTimeout(() => {
      setCards(prev => prev.filter(c => c.id !== cardId));
      setEdges(prev => prev.filter(e => e.from !== cardId && e.to !== cardId));

      // Track card deletion
      if (user && activeMapId && cardToDelete) {
        queueBehaviorEvent(user.uid, activeMapId, {
          type: "delete",
          cardId: String(cardId),
          meta: {
            position: { x: cardToDelete.x, y: cardToDelete.y },
            content_length: (cardToDelete.text + (cardToDelete.answer || "")).length,
            connected_edges: edges.filter(e => e.from === cardId || e.to === cardId).length
          }
        });
      }
    }, 160);
  }

  // Create a branch from a card
  function onBranch(cardId, side) {
    setCards(prev => {
      const src = prev.find(c => c.id === cardId);
      if (!src) return prev;

      const srcR = cardRect(src);
      const desired = proposeSlot(srcR, side);
      const others = prev.filter(c => c.id !== cardId).map(cardRect);
      const placed = placeWithoutOverlap(desired, others, side);

      const newId = Date.now();
      const newCard = withHome({
        id: newId,
        x: placed.x, y: placed.y, w: initialW, h: initialH,
        text: "New card",
        answer: "", loading: false, model: src.model || "gpt-5",
        style: src.style,
        isNew: true
      });

      // Edge add after the card exists
      setTimeout(() => {
        const uniqueEdgeId = `${cardId}->${newCard.id}-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
        setEdges(ed => ed.concat([{
          id: uniqueEdgeId,
          from: cardId, to: newCard.id,
          fromSide: side,
          toSide: oppositeSide(side),
        }]));
      }, 0);

      // Clear the isNew flag after animation frame
      setTimeout(() => {
        setCards(cards => cards.map(c => (c.id === newId ? { ...c, isNew: false } : c)));
      }, 300);

      return [...prev, newCard];
    });
  }

  // Panning with mouse middle/right
  const handleCanvasMouseDown = (e) => {
    if (e.button === 1 || e.button === 2) {
      isPanningRef.current = true;
      lastPanPositionRef.current = { x: e.clientX, y: e.clientY };
      e.preventDefault();
    }
  };
  const handleCanvasMouseMove = (e) => {
    if (isPanningRef.current) {
      const dx = e.clientX - lastPanPositionRef.current.x;
      const dy = e.clientY - lastPanPositionRef.current.y;
      trackedSetTransform(prev => ({ ...prev, x: prev.x + dx, y: prev.y + dy }));
      lastPanPositionRef.current = { x: e.clientX, y: e.clientY };
    }
  };
  const handleCanvasMouseUp = () => { isPanningRef.current = false; };

  // Wheel: pinch-zoom with Ctrl/Meta, otherwise two-finger pan
  const handleWheel = useCallback((e) => {
    if (!canvasRef.current) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const rect = canvasRef.current.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      const delta = -e.deltaY * 0.01;
      setTransform(prev => {
        const newScale = Math.min(Math.max(prev.scale + delta, MIN_SCALE), MAX_SCALE);
        const scaleFactor = newScale / prev.scale;
        const newX = mouseX - (mouseX - prev.x) * scaleFactor;
        const newY = mouseY - (mouseY - prev.y) * scaleFactor;
        return { x: newX, y: newY, scale: newScale };
      });
    } else {
      e.preventDefault();
      trackedSetTransform(prev => ({ ...prev, x: prev.x - e.deltaX, y: prev.y - e.deltaY }));
      lastPanPositionRef.current = { x: transform.x - e.deltaX, y: transform.y - e.deltaY };
    }
  }, [transform.x, transform.y]);

  // Attach wheel & touch listeners directly to canvas
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;

    const onWheel = (e) => handleWheel(e);
    el.addEventListener("wheel", onWheel, { passive: false });

    const onTouchStart = (e) => {
      if (e.touches.length === 2) {
        const [t1, t2] = [e.touches[0], e.touches[1]];
        const dx = t1.clientX - t2.clientX;
        const dy = t1.clientY - t2.clientY;
        initialTouchDistanceRef.current = Math.sqrt(dx * dx + dy * dy);
        lastPanPositionRef.current = { x: (t1.clientX + t2.clientX) / 2, y: (t1.clientY + t2.clientY) / 2 };
        e.preventDefault();
      }
    };
    const onTouchMove = (e) => {
      if (e.touches.length === 2 && canvasRef.current) {
        e.preventDefault();
        const [t1, t2] = [e.touches[0], e.touches[1]];
        const dx = t1.clientX - t2.clientX;
        const dy = t1.clientY - t2.clientY;
        const newDistance = Math.sqrt(dx * dx + dy * dy);
        const midX = (t1.clientX + t2.clientX) / 2;
        const midY = (t1.clientY + t2.clientY) / 2;

        if (initialTouchDistanceRef.current) {
          const zoomFactor = newDistance / initialTouchDistanceRef.current;
          const rect = canvasRef.current.getBoundingClientRect();
          const mouseX = midX - rect.left;
          const mouseY = midY - rect.top;

          setTransform(prev => {
            const rawScale = prev.scale * zoomFactor;
            const newScale = Math.min(Math.max(rawScale, MIN_SCALE), MAX_SCALE);
            const scaleFactor = newScale / prev.scale;

            const newX = mouseX - (mouseX - prev.x) * scaleFactor;
            const newY = mouseY - (mouseY - prev.y) * scaleFactor;

            const panDx = midX - lastPanPositionRef.current.x;
            const panDy = midY - lastPanPositionRef.current.y;

            return { x: newX + panDx, y: newY + panDy, scale: newScale };
          });

          initialTouchDistanceRef.current = newDistance;
          lastPanPositionRef.current = { x: midX, y: midY };
        }
      }
    };
    const onTouchEnd = () => {
      isPanningRef.current = false;
      initialTouchDistanceRef.current = null;
    };

    el.addEventListener("touchstart", onTouchStart, { passive: false });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd);

    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
    };
  }, [handleWheel]);

  // ✅ Smooth drag system with performance optimization
  const dragVisualUpdateRef = useRef(null); // for visual updates without React re-renders
  const lastCommitTimeRef = useRef(0);
  const COMMIT_INTERVAL = 16; // ~60fps for React state updates

  const handleCardMouseDown = (e, card) => {
    e.stopPropagation();
    // if we're in an expand cycle, remember that the user touched this card
    if (expandedOwnerRef.current) {
      userMovedRef.current.add(card.id);
    }

    // ✅ STOP ALL ANIMATIONS when user starts dragging
    animRef.current.forEach((animState, cardId) => {
      animState.active = false;
      animState.vx = 0;
      animState.vy = 0;
    });

    isDraggingRef.current = true;
    draggedCardRef.current = {
      id: card.id,
      offsetX: (e.clientX - transform.x) / transform.scale - card.x,
      offsetY: (e.clientY - transform.y) / transform.scale - card.y,
      startX: card.x,
      startY: card.y,
    };

    // Store reference to the DOM element for smooth visual updates
    const cardElement = e.currentTarget;
    dragVisualUpdateRef.current = cardElement;

    // ✅ Add dragging class to disable CSS transitions during drag
    cardElement.classList.add('dragging');
  };
  

  useEffect(() => {
    let raf = null;

    const onMove = (e) => {
      if (!isDraggingRef.current || !draggedCardRef.current) return;
      const { id, offsetX, offsetY } = draggedCardRef.current;
      const { x: tx, y: ty, scale } = transform;

      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (!isDraggingRef.current) return;

        let newX = (e.clientX - tx) / scale - offsetX;
        let newY = (e.clientY - ty) / scale - offsetY;

        // ❌ DISABLED: Collision detection during manual drag
        // Users should be able to overlap cards freely when dragging manually
        // Collision avoidance only happens when AI places cards
        // (This was causing the "spazzing" behavior)

        // ✅ SMOOTH VISUAL UPDATE - update DOM directly for smoothness
        if (dragVisualUpdateRef.current) {
          dragVisualUpdateRef.current.style.left = `${newX}px`;
          dragVisualUpdateRef.current.style.top = `${newY}px`;
        }

        // ✅ THROTTLED REACT STATE UPDATE - only update React state periodically
        const now = Date.now();
        if (now - lastCommitTimeRef.current > COMMIT_INTERVAL) {
          setCards(prev => prev.map(c => (c.id === id ? { ...c, x: newX, y: newY } : c)));
          lastCommitTimeRef.current = now;
        }
      });
    };

    const endDrag = () => {
      if (raf) cancelAnimationFrame(raf);
      const id = draggedCardRef.current?.id ?? null;
      const dragElement = dragVisualUpdateRef.current;
      
      isDraggingRef.current = false;
      draggedCardRef.current = null;
      
      // ✅ Remove dragging class to re-enable CSS transitions
      if (dragElement) {
        dragElement.classList.remove('dragging');
      }
      dragVisualUpdateRef.current = null;
      
      if (id != null && dragElement) {
        // ✅ FINAL POSITION SYNC - ensure React state matches visual position
        const finalX = parseFloat(dragElement.style.left) || 0;
        const finalY = parseFloat(dragElement.style.top) || 0;

        const originalCard = cards.find(c => c.id === id);
        const moved = originalCard && (Math.abs(originalCard.x - finalX) > 1 || Math.abs(originalCard.y - finalY) > 1);

        setCards(prev => prev.map(c => {
          if (c.id === id) {
            // Stop any animation for this card
            const animState = animRef.current.get(id);
            if (animState) {
              animState.active = false;
              animState.x = finalX;
              animState.y = finalY;
              animState.tx = finalX;
              animState.ty = finalY;
              animState.vx = 0;
              animState.vy = 0;
            }

            return {
              ...c,
              x: finalX,
              y: finalY,
              homeX: finalX, // ✅ commit as new home position
              homeY: finalY
            };
          }
          return c;
        }));

        // Track card move
        if (user && activeMapId && originalCard && moved) {
          queueBehaviorEvent(user.uid, activeMapId, {
            type: "move",
            cardId: String(id),
            meta: {
              old_position: { x: originalCard.x, y: originalCard.y },
              new_position: { x: finalX, y: finalY },
              distance: Math.sqrt(
                Math.pow(finalX - originalCard.x, 2) +
                Math.pow(finalY - originalCard.y, 2)
              )
            }
          });
        }

        // mark it as touched during this cycle (in case an expand is active)
        if (expandedId) userMovedRef.current.add(id);
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", endDrag);
    window.addEventListener("mouseleave", endDrag);
    window.addEventListener("blur", endDrag);

    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", endDrag);
      window.removeEventListener("mouseleave", endDrag);
      window.removeEventListener("blur", endDrag);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [transform]);


  const handleCardSize = useCallback((id, w) => {
    setCards(prev => prev.map(c => (c.id === id ? { ...c, w } : c)));
  }, []);

  const handleAddCard = () => {
    if (!canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const viewportCenterX = (rect.width / 2 - transform.x) / transform.scale;
    const viewportCenterY = (rect.height / 2 - transform.y) / transform.scale;

    const model = cards.length > 0 ? cards[0].model : "gpt-5";
    const newId = Date.now();
    const newCard = withHome({
      id: newId,
      x: viewportCenterX,
      y: viewportCenterY,
      w: initialW,
      h: 300,
      text: "New card",
      answer: "",
      loading: false,
      model
    });
    setCards(prev => [...prev, newCard]);

    // Track card creation
    if (user && activeMapId) {
      queueBehaviorEvent(user.uid, activeMapId, {
        type: "create",
        cardId: String(newId),
        meta: {
          position: { x: viewportCenterX, y: viewportCenterY },
          model: model,
          trigger: "manual"
        }
      });
    }
  };


    // ===== auth gate render =====
    if (!authReady) {
      return (
        <div className="auth-shell">
          <div className="auth-loading">Loading…</div>
        </div>
      );
    }
  
    if (!user) {
      return (
        <div className="auth-shell">
          <div className="auth-card">
            <h2 className="auth-title">Welcome to Mindmaps</h2>
            <p className="auth-subtitle">Sign in to create a map and save it to your account.</p>
            <div className="auth-actions">
              <button className="btn btn-google" onClick={signInGoogle}>Continue with Google</button>
            </div>
          </div>
        </div>
      );
    }


  // ---------- render ----------
  return (
    <main
      className={`app ${isLoaded ? "app-loaded" : "app-loading"}`}
      style={{
        ["--dock-shift"]: dockShift,
        ["--sidebar-w"]: `${sidebarW}px`,
        ["--canvas-header-h"]: "56px",
      }}
    >
      <Sidebar
        onOpenSettings={() => setSettingsOpen(true)}  // <-- NEW
        collapsed={sidebarCollapsed}
        onToggle={() => setSidebarCollapsed(v => !v)}
        maps={maps}
        activeId={activeMapId}
        onSelect={setActiveMapId}
        userName={user?.displayName ?? "Guest"}
        userPhotoURL={user?.photoURL ?? undefined}
        onSignOut={signOutNow}
        onCreateNew={handleCreateNewMap}
      />

      {/* NEW: content shell shifted by sidebar width */}
      <section className="content">
        <header className="canvas-header">
          <div className="canvas-header-inner">
            <div className="canvas-title">{mindmapTitle || "Mindmap"}</div>
            <div className="canvas-actions">
              <button
                className="h-icon-btn"
                title="Delete this mindmap"
                aria-label="Delete mindmap"
                disabled={!activeMapId}
                onClick={() => setConfirmOpen(true)}
              >
                <Trash size={18} />
              </button>
            </div>
          </div>
        </header>

        {/* Canvas now fills the remaining space under the header */}
        <div
          ref={canvasRef}
          className="canvas canvas-view canvas-fade"
          onMouseDown={handleCanvasMouseDown}
          onMouseMove={handleCanvasMouseMove}
          onMouseUp={handleCanvasMouseUp}
        >
          <div
            ref={transformElRef}
            className={`transform-container ${panAnimating ? "pan-animating" : ""}`}
            style={{
              width: WORLD_W,
              height: WORLD_H,
              transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
              transformOrigin: "0 0",
              position: "absolute",
              left: 0,
              top: 0,
            }}
          >
            {/* Edges */}
            <svg
              className="edge-layer"
              width={WORLD_W}
              height={WORLD_H}
              viewBox={`0 0 ${WORLD_W} ${WORLD_H}`}
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                pointerEvents: "none",
                overflow: "visible",
              }}
            >
              {edges.map(e => {
                const from = cards.find(c => String(c.id) === String(e.from));
                const to = cards.find(c => String(c.id) === String(e.to));
                if (!from || !to) {
                  console.warn(`Edge ${e.id}: could not find cards for ${e.from} → ${e.to}`);
                  return null;
                }
                const d = pathBetweenRects(cardRect(from), e.fromSide, cardRect(to), e.toSide);
                return <path key={e.id} d={d} className="edge" />;
              })}
            </svg>

            {/* Cards */}
            {(() => {
              // Compute expanded card once before mapping
              const expandedCard = expandedId ? cards.find(c => String(c.id) === String(expandedId)) : null;
              
              return cards.map(card => {
                // Create or retrieve ref for this card
                if (!refsMap.current[card.id]) {
                  refsMap.current[card.id] = React.createRef();
                }
                
                const obscured =
                  expandedCard &&
                  String(card.id) !== String(expandedCard.id) &&
                  domRectsOverlap(
                    refsMap.current[expandedCard.id]?.current,
                    refsMap.current[card.id]?.current
                  );

              return (
                <EditableCard
                  key={card.id}
                  card={card}
                  ref={refsMap.current[card.id]}
                  obscured={!!obscured}
                  highlighted={String(card.id) === String(highlightId)}
                  expandedId={expandedId} // Pass expandedId so card knows if it's expanded
                  editingId={editingId}
                  setEditingId={setEditingId}
                  handleCardMouseDown={handleCardMouseDown}
                  transformKey={`${transform.x}|${transform.y}|${transform.scale}`}
                  onSubmitCard={(id, text) => runCardLLM(id, text)}
                  onBranch={onBranch}
                  onDelete={deleteCard}
                  onSize={handleCardSize}
                  onHoverExpand={onHoverExpand}
                  onHoverCollapse={onHoverCollapse}
                  // NEW: Hover controller methods
                  requestExpand={hoverCtlRef.current?.requestExpand}
                  requestCollapse={hoverCtlRef.current?.requestCollapse}
                  onMenuOpen={lockExpand}
                  onMenuClose={unlockExpand}
                  // NEW: Pin functionality
                  isPinned={!!card.pinned}
                  onTogglePin={handleTogglePin}
                  // NEW: Behavior tracking
                  uid={user?.uid}
                  mapId={activeMapId}
                  getCardsSnapshot={getCardsSnapshot}
                  setCards={setCards}
                />
              );
            });
            })()}
          </div>
        </div>
      </section>

      {/* TOOL DOCK */}
      {/* <div className={`dock ${searching || chatting ? "dock--out" : "dock--in"}`}>
        <button className="bar-btn" onClick={handleAddCard}><Plus /></button>
        <button className="bar-btn" onClick={openSearch}><Search /></button>
        <button className="bar-btn" onClick={openChat}><MessageCircle /></button>
      </div> */}

      {/* PERSISTENT SEARCH BAR */}
      <form className="dock-search dock-search--in" onSubmit={onSearch}>
  {pendingJob || DEBUG_PENDING ? (
    <div className="dock-search-pending" role="status" aria-live="polite">
      <span className="pending-text" data-text={thoughts[thoughtIdx] ?? (barMode === "search" ? "Thinking" : "Connecting")}>
        <span className="pending-base">{thoughts[thoughtIdx] ?? (barMode === "search" ? "Thinking" : "Connecting")}</span>
        <span className="pending-shine" aria-hidden="true">{thoughts[thoughtIdx] ?? (barMode === "search" ? "Thinking" : "Connecting")}</span>
      </span>
    </div>
  ) : (
    <>
      <button 
        type="button" 
        ref={plusBtnRef} 
        className="dock-plus-btn"
        onClick={toggleDockMenu}
        aria-haspopup="menu"
        aria-expanded={dockMenuOpen ? "true" : "false"}
        aria-controls="dock-plus-menu"
      >
        <Plus size={16} />
      </button>

  <div className="dock-search-input-wrap">
    <textarea
      ref={searchRef}
      className="dock-search-input"
      placeholder={barMode === "search" ? "Talk to your agent…" : "Ask anything…"}
      rows={1}
      data-multi="0"
      value={inputValue}
      onChange={(e) => {
        setInputValue(e.target.value);
        // auto-grow
        const el = e.target;
        el.style.height = "0px";
        el.style.height = el.scrollHeight + "px";

        // detect multi-line vs single-line
        const singleLinePx = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--control')) || 36;
        const isMulti = el.scrollHeight > singleLinePx + 1;   // +1 to avoid jitter
        el.setAttribute("data-multi", isMulti ? "1" : "0");
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          onSearch(e);
        }
      }}
    />
  </div>

  <button type="submit" className="dock-send-btn">
    <ArrowUp size={16} />
  </button>
    </>
  )}

  {/* POP MENU - Render at portal root for better positioning */}
  {dockMenuOpen && (
  <div
    id="dock-plus-menu"
    className="floating-menu in"
    style={{
      position: "fixed",
      left: "110px",
      bottom: "0px",
      transform: "translate(-50%, -50%)",
      zIndex: 10050
    }}
    role="menu"
  >
    <button className="menu-btn" onClick={handleAddCard} role="menuitem">
      <span className="menu-icon"><Layers size={16} strokeWidth={2} /></span>
      <span>Add new card</span>
    </button>

    <div className="menu-sep" role="separator" aria-hidden="true" />

    <button className="menu-btn" onClick={() => setBarMode("search")}>
  <Sparkles size={16} style={{ marginRight: 8 }} />
  <span style={{ flex: 1 }}>Agent mode</span>
  {barMode === "search" && <Check size={14} />}
</button>

<button className="menu-btn" onClick={() => setBarMode("agent")}>
  <Search size={16} style={{ marginRight: 8 }} />
  <span style={{ flex: 1 }}>Search mode</span>
  {barMode === "agent" && <Check size={14} />}
</button>

  </div>
)}



</form>






      {/* CHAT PANEL */}
      {/* <form
        className={`dock-chat ${chatting ? "dock-chat--in" : "dock-chat--out"}`}
        onSubmit={onSendChat}
        aria-hidden={!chatting}
        aria-label="Chat with canvas"
      >
        <div className="dock-chat-head">
          <MessageCircle className="dock-chat-icon" aria-hidden />
          <button type="button" className="dock-chat-close" onClick={closeChat} aria-label="Close chat">
            <X />
          </button>
        </div>

        <div className="dock-chat-log">
          {chatLog.map((m, i) => (
            <div key={i} className={`chat-message ${m.role === "user" ? "user" : "ai"}`}>
              {m.role === "ai"
                ? <div className="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(m.text) }} />
                : m.text}
            </div>
          ))}
        </div>

        <div className="chat-editor" onClick={() => chatInputRef.current?.focus()}>
          <textarea
            ref={chatInputRef}
            className="chat-editor-input"
            placeholder="Type a message…"
            rows={1}
            onInput={(e) => {
              const el = e.currentTarget;
              el.style.height = "0px";
              el.style.height = Math.min(el.scrollHeight, 6 * 22 + 24) + "px";
              el.parentElement?.setAttribute("data-multi", el.scrollHeight > 34 ? "1" : "0");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                onSendChat(e);
              }
            }}
          />
          <button type="submit" className="chat-editor-send" aria-label="Send" onClick={onSendChat}>
            <ArrowUp size={18} />
          </button>
        </div>
      </form> */}
      
      {confirmOpen && (
        <div
          className="confirm-overlay"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmOpen(false);
          }}
        >
          <div className="confirm-card" role="document">
            <div className="confirm-title">Delete this mindmap?</div>
            <div className="confirm-text">This can't be undone.</div>

            {deleteErr && <div className="confirm-error">⚠ {deleteErr}</div>}

            <div className="confirm-actions">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setConfirmOpen(false)}
                disabled={deleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={onDeleteActive}
                disabled={deleting}
              >
                {deleting ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSave={() => {
          // TODO: persist settings if needed
        }}
      />

      {settingsOpen && (
  <div
    className="settings-overlay"
    onClick={(e)=> e.target === e.currentTarget && setSettingsOpen(false)}
  >
    <div className="settings-panel" role="dialog" aria-modal="true">
      {/* your settings UI goes here */}
      <button
        className="h-btn"
        style={{ position: "absolute", top: 12, right: 12 }}
        onClick={() => setSettingsOpen(false)}
      >
        Close
      </button>
    </div>
  </div>
)}


      
    </main>
  );
}