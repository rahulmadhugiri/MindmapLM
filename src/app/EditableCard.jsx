"use client";

import { useRef, useEffect, useState } from "react";
import { Ellipsis, Split, Wand2, Copy, Trash2, Check } from "lucide-react";
import FloatingHandle from "./FloatingHandle";
import FloatingMenu from "./FloatingMenu";

export default function EditableCard({
  card,
  editingId,
  setEditingId,
  setCards,
  handleCardMouseDown,
  transformKey, // `${transform.x}|${transform.y}|${transform.scale}`
}) {
  const editorRef = useRef(null);
  const cardRef = useRef(null);

  // ── Actions (ellipsis) menu ────────────────────────────────────────────────
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtnRef = useRef(null);

  // ── Model picker menu (footer) ─────────────────────────────────────────────
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const modelBtnRef = useRef(null);

  const MODEL_GROUPS = [
    { vendor: "OpenAI",    items: ["gpt-5", "gpt-4o", "gpt-4o-mini"] },
    { vendor: "Anthropic", items: ["claude-3.5-sonnet", "claude-3.5-haiku"] },
    { vendor: "Mistral",   items: ["mistral-large", "mistral-small"] },
    { vendor: "Meta",      items: ["llama-3.1-405b", "llama-3.1-70b"] },
  ];
  const currentModel = card.model ?? "gpt-5";

  // ── Connector handle hover logic (edge-proximity) ──────────────────────────
  const [hoverSide, setHoverSide] = useState(null); // "left" | "right" | "top" | "bottom" | null
  const [handleOpen, setHandleOpen] = useState(false);
  const hideTimerRef = useRef(null);
  const EDGE_HIT = 25; // px band from the edge to show the handle

  const pickSideFromPointer = (e) => {
    if (!cardRef.current) return;
    const r = cardRef.current.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;

    const dLeft = x, dRight = r.width - x, dTop = y, dBottom = r.height - y;
    const min = Math.min(dLeft, dRight, dTop, dBottom);

    if (min > EDGE_HIT) {
      setHoverSide(null);
      setHandleOpen(false);
      return;
    }
    let side = "bottom";
    if (min === dLeft) side = "left";
    else if (min === dRight) side = "right";
    else if (min === dTop) side = "top";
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
    // TODO: start linking from { nodeId: card.id, port: hoverSide }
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

  return (
    <div
      ref={cardRef}
      className={`card ${(menuOpen || modelMenuOpen) ? "show-menu" : ""}`}
      style={{ left: `${card.x}px`, top: `${card.y}px` }}
      onMouseDown={(e) => {
        const el = e.target;
        if (el.closest(".icon-btn") || el.closest(".editable")) return;
        handleCardMouseDown(e, card);
      }}
      onMouseEnter={onCardMouseEnter}
      onMouseMove={onCardMouseMove}
      onMouseLeave={onCardMouseLeave}
    >
      <div className="card-title">New Block</div>

      {/* ── Ellipsis (actions) ── */}
      <div className="card-actions">
        <button
          ref={menuBtnRef}
          className="icon-btn"
          aria-label="More"
          title="More"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); setMenuOpen(v => !v); }}
        >
          <Ellipsis size={18} />
        </button>
      </div>

      {/* Actions menu (portal) */}
      <FloatingMenu
        anchorRef={menuBtnRef}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        gap={12}
        watchKey={transformKey}
      >
        <div className="menu-section" aria-label="Block">
          <button className="menu-btn" role="menuitem" onClick={() => { /* TODO: rewrite */ setMenuOpen(false); }}>
            <span className="menu-icon"><Wand2 strokeWidth={2} /></span>
            <span>Rewrite with…</span>
          </button>
          <button className="menu-btn" role="menuitem" onClick={() => { /* TODO: duplicate */ setMenuOpen(false); }}>
            <span className="menu-icon"><Copy strokeWidth={2} /></span>
            <span>Duplicate</span>
          </button>
          <button className="menu-btn menu-btn--danger" role="menuitem" onClick={() => { /* TODO: delete */ setMenuOpen(false); }}>
            <span className="menu-icon"><Trash2 strokeWidth={2} /></span>
            <span>Delete</span>
          </button>
        </div>
      </FloatingMenu>

      {/* ── Floating connector handle (portal) ── */}
      {hoverSide && (
        <FloatingHandle
          anchorRef={cardRef}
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

      {/* ── Body / editor ── */}
      <div className="card-body">
        <div
          ref={editorRef}
          className="editable"
          role="textbox"
          contentEditable
          suppressContentEditableWarning
          data-placeholder="Plan anything..."
          onFocus={() => setEditingId(card.id)}
          onInput={(e) => {
            const el = e.currentTarget;
            const value = el.textContent ?? "";
            const isEmpty = value.replace(/\u00A0/g, " ").trim().length === 0;
            el.dataset.empty = isEmpty ? "true" : "false";
            if (isEmpty) el.innerHTML = "";
            setCards(prev => prev.map(c => c.id === card.id ? ({ ...c, text: value }) : c));
          }}
          onBlur={(e) => {
            setEditingId(null);
            const el = e.currentTarget;
            const value = el.textContent ?? "";
            const isEmpty = value.replace(/\u00A0/g, " ").trim().length === 0;
            el.dataset.empty = isEmpty ? "true" : "false";
            if (isEmpty) el.innerHTML = "";
            setCards(prev => prev.map(c => c.id === card.id ? ({ ...c, text: isEmpty ? "" : value }) : c));
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </div>

      {/* ── Footer (model picker anchor) ── */}
      <div
        ref={modelBtnRef}
        className="card-footer"
        role="button"
        aria-haspopup="menu"
        aria-expanded={modelMenuOpen}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => { e.stopPropagation(); setModelMenuOpen(v => !v); }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setModelMenuOpen(v => !v); }
        }}
      >
        {currentModel}
      </div>

      {/* Model picker menu (portal) */}
      <FloatingMenu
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
                    setCards(prev => prev.map(c => c.id === card.id ? ({ ...c, model: m }) : c));
                    setModelMenuOpen(false);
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
    </div>
  );
}
