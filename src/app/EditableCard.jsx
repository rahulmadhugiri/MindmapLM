"use client";

import { useRef, useEffect, useState, forwardRef } from "react";
import { Ellipsis, Split, Wand2, Copy, Trash2, Check, Palette, ChevronRight, Pin } from "lucide-react";
import FloatingHandle from "./FloatingHandle";
import FloatingMenu from "./FloatingMenu";
import { CARD_COLORS, DEFAULT_CARD_STYLE } from "../components/colors";
import { renderMarkdown } from "@/lib/md";
import {
  scheduleBehaviorPatchDebounced,
  queueBehaviorEvent,
} from "@/lib/persistBehavior";

const EditableCard = forwardRef((props, ref) => {
  const {
  card,
  obscured = false,        // NEW
  highlighted = false,
  expandedId,              // NEW: passed from parent
  editingId,
  setEditingId,
  setCards,
  handleCardMouseDown,
  transformKey, // `${transform.x}|${transform.y}|${transform.scale}`
  onSubmitCard,
  onDelete,
  onBranch,
  onSize,
  onHoverExpand,
  onHoverCollapse,
  // NEW: Hover controller methods
  requestExpand,
  requestCollapse,
  onMenuOpen,
  onMenuClose,

  // NEW: Pin functionality
  isPinned = false,
  onTogglePin,

  // NEW: Behavior tracking
  uid,
  mapId,
  getCardsSnapshot,

  ...restProps
  } = props;
  const editorRef = useRef(null);
  const rootRef = useRef(null);
  
  // Merge external ref with internal rootRef
  useEffect(() => {
    if (typeof ref === "function") {
      ref(rootRef.current);
    } else if (ref) {
      ref.current = rootRef.current;
    }
  }, [ref]);

  

  const COLLAPSED_H = 300;                // keep in sync with your collapsed height
  const [hasOverflow, setHasOverflow] = useState(false);
  
  // Derive expanded state from parent's expandedId instead of local state
  const isExpanded = String(expandedId) === String(card.id);

   // Helper to measure full content height of the card (including paddings)
   // Replace your measureExpandedHeight with this:


   


   const measureExpandedHeight = () => {
    const root   = rootRef.current;
    if (!root) return COLLAPSED_H;
  
    const body   = root.querySelector(".card-body");
    const footer = root.querySelector(".card-footer");
  
    const cs = getComputedStyle(root);
    const padT = parseFloat(cs.paddingTop)    || 0;
    const padB = parseFloat(cs.paddingBottom) || 0;
  
    const bodyH   = body   ? body.scrollHeight               : 0;              // full content
    const footerH = footer ? footer.getBoundingClientRect().height : 0;       // absolute => not in scrollHeight
  
    // give the footer a little breathing room so it never clips
    const EXTRA = 0;
  
    return Math.max(COLLAPSED_H, Math.ceil(bodyH + footerH + padT + padB + EXTRA));
  };


  const handleEnter = (e) => {
    // preserve your existing side-handle hover logic
    onCardMouseEnter(e);

    // Only use hover controller - it will call onHoverExpand which sets isExpanded
    requestExpand?.(card.id, measureExpandedHeight());
  };

  const handleLeave = () => {
    onCardMouseLeave();
    if (colorOpen || modelMenuOpen || menuOpen) return;
    if (isPinned) return;                // 👈 don't auto-collapse when pinned

    // Only use hover controller - it will call onHoverCollapse which sets isExpanded
    requestCollapse?.(card.id);
  };

  // Enhanced pin toggle handler with behavior tracking
  const handleTogglePin = (newPinned) => {
    if (!uid || !mapId || !getCardsSnapshot || !setCards) return;
    
    // Call the original pin toggle handler
    onTogglePin?.(card.id, newPinned, measureExpandedHeight());
    
    // Track the behavior change
    scheduleBehaviorPatchDebounced(
      uid, 
      mapId, 
      { [String(card.id)]: { isPinned: newPinned, isExpanded: newPinned ? true : undefined, interactedAt: null } }, 
      getCardsSnapshot,
      setCards // 👈 add setCards to avoid race condition
    );
    queueBehaviorEvent(uid, mapId, { type: newPinned ? "pin" : "unpin", cardId: String(card.id) });
  };


  // Track card selection/focus changes
  const handleSelect = (selected) => {
    if (!uid || !mapId || !getCardsSnapshot || !setCards) return;

    scheduleBehaviorPatchDebounced(
      uid,
      mapId,
      { [String(card.id)]: { isSelected: selected, interactedAt: null } },
      getCardsSnapshot,
      setCards
    );
    queueBehaviorEvent(uid, mapId, {
      type: selected ? "select" : "deselect",
      cardId: String(card.id)
    });
  };




  useEffect(() => {
    if (!rootRef.current) return;
    const el = rootRef.current;

    const measure = () => {
      const r = el.getBoundingClientRect();
      onSize?.(card.id, Math.ceil(r.width)); // ⬅️ width only
    };
    measure();

    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [card.id, onSize]);

  // ✅ Detect overflow while collapsed
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
  
    const body = root.querySelector(".card-body");
    if (!body) return;
  
    const COLLAPSED_H = 300;
    const isCollapsed = (card.h ?? COLLAPSED_H) <= COLLAPSED_H + 1;
  
    const check = () => {
      // visible height of the body (padding included, scrollbar excluded)
      const visible = body.clientHeight;
      // total content height (including overflow)
      const content = body.scrollHeight;
      // Consider overflow if content is at least 30px taller than visible area
      const over = isCollapsed && (content > visible + 30);
      setHasOverflow(over);
    };
  
    const ro = new ResizeObserver(check);
    ro.observe(body);
  
    const mo = new MutationObserver(check);
    mo.observe(body, { childList: true, subtree: true, characterData: true });
  
    // Check immediately and then again after a short delay to ensure layout has settled
    check();
    setTimeout(check, 100);

    return () => { 
      ro.disconnect(); 
      mo.disconnect(); 
    };
  }, [card.h]);

  // ✅ Track visibility changes with IntersectionObserver
  useEffect(() => {
    const el = rootRef.current;
    if (!el || !uid || !mapId || !getCardsSnapshot || !setCards) return;
    
    let lastVisible = !!card.isVisible;
    let timer;

    const send = (vis) => {
      if (vis === lastVisible) return;
      lastVisible = vis;
      scheduleBehaviorPatchDebounced(
        uid, 
        mapId, 
        { [String(card.id)]: { isVisible: vis, interactedAt: null } }, 
        getCardsSnapshot,
        setCards // 👈 add setCards to avoid race condition
      );
      queueBehaviorEvent(uid, mapId, { type: vis ? "view_in" : "view_out", cardId: String(card.id) });
    };

    const io = new IntersectionObserver((entries) => {
      const e = entries[0];
      const vis = !!(e?.isIntersecting && e.intersectionRatio > 0.01);
      clearTimeout(timer);
      timer = setTimeout(() => send(vis), 400);
    }, { threshold: [0, 0.01, 0.5, 1] });

    io.observe(el);
    return () => { 
      clearTimeout(timer); 
      io.disconnect(); 
    };
  }, [uid, mapId, card.id, getCardsSnapshot, setCards]);

  // ✅ Track expand/collapse state changes
  const lastExpandedRef = useRef(isExpanded);
  useEffect(() => {
    if (!uid || !mapId || !getCardsSnapshot || !setCards) return;
    
    const wasExpanded = lastExpandedRef.current;
    const nowExpanded = isExpanded;
    
    if (wasExpanded !== nowExpanded) {
      scheduleBehaviorPatchDebounced(
        uid, 
        mapId, 
        { [String(card.id)]: { isExpanded: nowExpanded, interactedAt: null } }, 
        getCardsSnapshot,
        setCards // 👈 add setCards to avoid race condition
      );
      queueBehaviorEvent(uid, mapId, { type: nowExpanded ? "expand" : "collapse", cardId: String(card.id) });
    }
    
    lastExpandedRef.current = nowExpanded;
  }, [isExpanded, uid, mapId, card.id, getCardsSnapshot, setCards]);
  

  const styleBg = card.style?.bg ?? DEFAULT_CARD_STYLE.bg;
  const styleBorder = card.style?.border ?? DEFAULT_CARD_STYLE.border;

  // ── Actions (ellipsis) menu ────────────────────────────────────────────────
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtnRef = useRef(null);

  // ── Model picker menu (footer) ─────────────────────────────────────────────
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const modelBtnRef = useRef(null);

  // ── Color submenu (single source of truth + tiny delay) ────────────────────
  const [colorOpen, setColorOpen] = useState(false);
  const colorBtnRef = useRef(null);
  const colorTimer = useRef(null);
  const openColor  = () => { clearTimeout(colorTimer.current); setColorOpen(true); };
  const closeColor = () => { clearTimeout(colorTimer.current); colorTimer.current = setTimeout(() => setColorOpen(false), 160); };

  const MODEL_GROUPS = [
    { vendor: "OpenAI",    items: ["gpt-5", "gpt-4o", "gpt-4o-mini"] },
    { vendor: "Anthropic", items: ["claude-3.5-sonnet", "claude-3.5-haiku"] },
    { vendor: "Mistral",   items: ["mistral-large", "mistral-small"] },
    { vendor: "Meta",      items: ["llama-3.1-405b", "llama-3.1-70b"] },
  ];
  const currentModel = card.model ?? "gpt-5";

  // ── Connector handle hover logic (edge-proximity) ──────────────────────────
  const [hoverSide, setHoverSide] = useState(null);
  const [handleOpen, setHandleOpen] = useState(false);
  const hideTimerRef = useRef(null);
  const EDGE_HIT = 25;

  const pickSideFromPointer = (e) => {
    if (!rootRef.current) return;
    const r = rootRef.current.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;

    // Apply a slight bias to make bottom detection more sensitive
    // This helps with the issue of bottom connectors being hard to trigger
    const BOTTOM_BIAS = 0.9; // Make bottom edge detection slightly more sensitive
    
    const dLeft = x;
    const dRight = r.width - x;
    const dTop = y;
    const dBottom = (r.height - y) * BOTTOM_BIAS; // Apply bias to bottom edge
    
    const min = Math.min(dLeft, dRight, dTop, dBottom);

    if (min > EDGE_HIT) {
      setHoverSide(null);
      setHandleOpen(false);
      return;
    }
    
    // Determine which side is closest
    let side;
    if (min === dLeft) side = "left";
    else if (min === dRight) side = "right";
    else if (min === dTop) side = "top";
    else side = "bottom"; // Bottom side
    
    // Debug log to help diagnose issues
    // console.log("Side detection:", { side, dLeft, dRight, dTop, dBottom, min });
    
    setHoverSide(side);
    setHandleOpen(true);
  };

  const onCardMouseEnter = (e) => pickSideFromPointer(e);
  const onCardMouseMove  = (e) => pickSideFromPointer(e);
  const onCardMouseLeave = () => {
    clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => setHandleOpen(false), 120);
  };

  const onHandleMouseDown = (e) => {
    e.stopPropagation();
    if (!hoverSide) return;
    onBranch?.(card.id, hoverSide);
    setHandleOpen(false);
  };

  // ── Keep editable content in sync + placeholder state ──────────────────────
  useEffect(() => {
    if (editingId !== card.id && editorRef.current) {
      const dom = editorRef.current;
      const next = card.text || "";
      if (dom.textContent !== next) dom.textContent = next;
      const text = (dom.textContent || "").replace(/\u00A0/g, " ").trim();
      dom.dataset.empty = text.length ? "false" : "true";
      if (!text.length) dom.innerHTML = "";
    }
  }, [card.id, card.text, editingId]);

  const anyMenuOpen = !!(colorOpen || modelMenuOpen || menuOpen);


  useEffect(() => {
    if (anyMenuOpen) onMenuOpen?.(card.id);
    else onMenuClose?.(card.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anyMenuOpen, card.id]);

  

  return (
    <div
      ref={rootRef}
      className={[
        "card",
        isExpanded ? "expanded" : "",
        (menuOpen || modelMenuOpen) ? "show-menu" : "",
        obscured ? "is-obscured" : "",     // NEW
      ].join(" ")}
      data-id={card.id}                               // REQUIRED for hover controller
      data-collapsed={(card.h ?? COLLAPSED_H) <= COLLAPSED_H + 1 ? "1" : "0"}   // NEW
      data-overflow={hasOverflow ? "1" : "0"}                                    // NEW
      style={{
        left: `${card.x}px`,
        top: `${card.y}px`,
        backgroundColor: styleBg,
        borderColor: styleBorder,
        height: `${card.h ?? COLLAPSED_H}px`,
        ["--card-bg"]: styleBg,                                           // NEW
        zIndex: isExpanded ? 2000 : 1,     // NEW: sit on top when expanded
        pointerEvents: obscured ? "none" : "auto", // optional: don't capture mouse if hidden
      }}
      // Use pointer events on the card root for hover controller
      onPointerEnter={handleEnter}
      onPointerLeave={handleLeave}
      onMouseDown={(e) => {
        const el = e.target;
        if (el.closest(".icon-btn") || el.closest(".editable")) return;
        handleCardMouseDown(e, card);
      }}
      onMouseMove={onCardMouseMove}
    >



      {/* Actions menu (portal) */}
      <FloatingMenu
        className={menuOpen ? "fly in" : "fly"}
        anchorRef={menuBtnRef}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        gap={12}
        watchKey={transformKey}
      >
        <div className="menu-section" aria-label="Block">
          {/* Color parent item – keeps submenu open while traveling */}
          <button
            ref={colorBtnRef}
            className="menu-btn"
            role="menuitem"
            onMouseEnter={openColor}
            onMouseLeave={closeColor}
            onFocus={openColor}
            onBlur={closeColor}
            onClick={(e) => e.preventDefault()}
          >
            <span className="menu-icon" aria-hidden><Palette strokeWidth={2} /></span>
            <span>Color</span>
            <span style={{ marginLeft: "auto", opacity: .55 }}><ChevronRight strokeWidth={2} /></span>
          </button>

          <button className="menu-btn" role="menuitem" onClick={() => { /* TODO: rewrite */ setMenuOpen(false); }}>
            <span className="menu-icon"><Wand2 strokeWidth={2} /></span>
            <span>Rewrite with…</span>
          </button>
          <button className="menu-btn" role="menuitem" onClick={() => { /* TODO: duplicate */ setMenuOpen(false); }}>
            <span className="menu-icon"><Copy strokeWidth={2} /></span>
            <span>Duplicate</span>
          </button>
          <button className="menu-btn menu-btn--danger" role="menuitem" onClick={() => { /* TODO: delete */ setMenuOpen(false); onDelete?.(card.id); }}>
            <span className="menu-icon"><Trash2 strokeWidth={2} /></span>
            <span>Delete</span>
          </button>
        </div>
      </FloatingMenu>

      {/* Color submenu (portal) */}
      <FloatingMenu
        className={colorOpen ? "fly in" : "fly"}
        anchorRef={colorBtnRef}
        open={colorOpen}
        onClose={() => setColorOpen(false)}
        gap={8}
        side="right"
        watchKey={transformKey}
      >
        {/* Keep it open while pointer is inside the submenu */}
        <div
          className="menu-section"
          aria-label="Background"
          onMouseEnter={openColor}
          onMouseLeave={closeColor}
          onFocus={openColor}
          onBlur={closeColor}
          
        >
          {CARD_COLORS.map(c => {
            const active =
              card.style?.bg === c.bg && card.style?.border === c.border;
            return (
              <button
                key={c.key}
                className={`menu-btn color-swatch ${active ? "menu-btn--current" : ""}`}
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  const oldStyle = card.style;
                  setCards(prev => prev.map(x =>
                    x.id === card.id ? { ...x, style: { bg: c.bg, border: c.border } } : x
                  ));
                  setColorOpen(false);
                  setMenuOpen(false);

                  // Track color/style change
                  if (uid && mapId) {
                    queueBehaviorEvent(uid, mapId, {
                      type: "color_change",
                      cardId: String(card.id),
                      meta: {
                        old_bg: oldStyle?.bg,
                        old_border: oldStyle?.border,
                        new_bg: c.bg,
                        new_border: c.border
                      }
                    });
                  }
                }}
              >
                <span
                  className="swatch"
                  style={{ backgroundColor: c.bg, borderColor: c.border }}
                />
                <span className="menu-label">{c.label}</span>
              </button>
            );
          })}

          <div className="menu-sep" />

          <button
            className="menu-btn"
            onClick={() => {
              setCards(prev => prev.map(x =>
                x.id === card.id ? { ...x, style: undefined } : x
              ));
              setColorOpen(false);
              setMenuOpen(false);
            }}
          >
            Reset to default
          </button>
        </div>
      </FloatingMenu>

      {/* ── Floating connector handle (portal) ── */}
      {hoverSide && (
        <FloatingHandle
          anchorRef={rootRef}
          open={handleOpen}
          side={hoverSide}
          gap={12}
          size={32}
          zoneDepth={120}
          zonePad={10}
          watchKey={transformKey}
          onEnter={() => { clearTimeout(hideTimerRef.current); setHandleOpen(true); }}
          onLeave={() => {
            clearTimeout(hideTimerRef.current);
            hideTimerRef.current = setTimeout(() => setHandleOpen(false), 120);
          }}
          onMouseDown={onHandleMouseDown}
        >
          <Split size={14} strokeWidth={2} />
        </FloatingHandle>
      )}

      {/* NEW: wrap the visible content so we can blur only the inside */}
      <div className="card-blur-wrap">
        {/* ── Body / content ── */}
        <div className="card-body">
        <div className={`card-answer ${card.loading ? "is-loading" : ""}`}>
          {card.answer && (
            <div
              className="md"
              dangerouslySetInnerHTML={{ __html: renderMarkdown(card.answer || "") }}
            />
          )}
        </div>

        </div>

        {/* ── Footer toolbar (hidden until hover) ── */}
<div className="card-footer" role="group" aria-label="Card toolbar">
  {/* Left: action icons */}
  <div className="footer-actions">
      <button
        className="icon-btn"
        aria-label="Color"
        title="Color"
        ref={colorBtnRef}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          setColorOpen(v => !v);
        }}
      >
        <Palette size={16} />
      </button>

    <button
      className="icon-btn"
      aria-label="Delete"
      title="Delete"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={() => {
        onDelete?.(card.id);
      }}
    >
      <Trash2 size={16} />
    </button>
  </div>

  {/* Right: model picker pill (same behavior as before) */}
  <button
    ref={modelBtnRef}
    className="model-pill"
    aria-haspopup="menu"
    aria-expanded={modelMenuOpen}
    onMouseDown={(e) => e.stopPropagation()}
    onClick={(e) => {
      e.stopPropagation();
      setModelMenuOpen(v => !v);
    }}
    onKeyDown={(e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setModelMenuOpen(v => !v);
      }
    }}
  >
    {currentModel}
  </button>
</div>
      </div>


      {/* Model picker menu (portal) */}
      <FloatingMenu
        className={modelMenuOpen ? "fly in" : "fly"}
        anchorRef={modelBtnRef}
        open={modelMenuOpen}
        onClose={() => setModelMenuOpen(false)}
        gap={10}
        offsetY={6}
        watchKey={transformKey}
      >
        {MODEL_GROUPS.map(g => (
          <div key={g.vendor} className="menu-section">
            <div className="menu-heading">{g.vendor}</div>
            {g.items.map(m => {
              const active = m === currentModel;
              return (
                <button
                  key={m}
                  className={`menu-btn ${active ? "menu-btn--current" : ""}`}
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => {
                    const oldModel = card.model;
                    setCards(prev => prev.map(c => c.id === card.id ? ({ ...c, model: m }) : c));
                    setModelMenuOpen(false);

                    // Track model change
                    if (uid && mapId) {
                      queueBehaviorEvent(uid, mapId, {
                        type: "model_change",
                        cardId: String(card.id),
                        meta: {
                          old_model: oldModel,
                          new_model: m
                        }
                      });
                    }
                  }}
                >
                  <span className="menu-label">{m}</span>
                  {active && <Check size={16} style={{ marginLeft: "auto" }} />}
                </button>
              );
            })}
          </div>
        ))}
      </FloatingMenu>

      {/* ✅ Fade affordance (shows only when collapsed+overflow via CSS) */}
      <div 
        className="card-fade-hint" 
        aria-hidden="true"
        style={{ opacity: hasOverflow ? 1 : 0 }}
      ></div>

      {highlighted && (
        <div className="card-highlight" aria-hidden>
          <svg width="100%" height="100%">
            <rect
              x="1.5"
              y="1.5"
              width="calc(100% - 3px)"
              height="calc(100% - 3px)"
              rx="14"
              ry="14"
              className="card-highlight-stroke"
            />
          </svg>
        </div>
      )}
    </div>
  );
});

export default EditableCard;
