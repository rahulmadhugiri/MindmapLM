"use client";

import { createPortal } from "react-dom";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export default function FloatingHandle({
  anchorRef,
  open,
  side,                 // "left" | "right" | "top" | "bottom"
  gap = 10,
  size = 22,
  onMouseDown,
  onEnter,              // called when cursor enters handle OR zone
  onLeave,              // called when cursor leaves handle AND zone
  duration = 140,
  watchKey,             // `${transform.x}|${transform.y}|${transform.scale}`
  // NEW: zone sizing
  zoneDepth = 220,      // how far the zone extends outward
  zonePad = 8,          // extra padding along the orthogonal axis
  children,
}) {
  // ---- state/refs
  const nodeRef = useRef(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const [zone, setZone] = useState({ left: 0, top: 0, width: 0, height: 0 });
  const [shouldRender, setShouldRender] = useState(open);
  const [visible, setVisible] = useState(false);
  const [armed, setArmed] = useState(false);

  // Position both the handle and the zone
  const compute = useCallback(() => {
    const card = anchorRef?.current;
    const node = nodeRef.current;
    if (!card || !node) return;

    const r = card.getBoundingClientRect();
    let left = 0, top = 0;
    let zl = 0, zt = 0, zw = 0, zh = 0;

    if (side === "right") {
      left = r.right + gap;
      top  = r.top + r.height / 2 - size / 2;

      zl = r.right;
      zt = Math.max(8, r.top - zonePad);
      zw = zoneDepth;
      zh = r.height + zonePad * 2;
    } else if (side === "left") {
      left = r.left - gap - size;
      top  = r.top + r.height / 2 - size / 2;

      zl = r.left - zoneDepth;
      zt = Math.max(8, r.top - zonePad);
      zw = zoneDepth;
      zh = r.height + zonePad * 2;
    } else if (side === "top") {
      left = r.left + r.width / 2 - size / 2;
      top  = r.top - gap - size;

      zl = Math.max(8, r.left - zonePad);
      zt = r.top - zoneDepth;
      zw = r.width + zonePad * 2;
      zh = zoneDepth;
    } else { // bottom
      left = r.left + r.width / 2 - size / 2;
      top  = r.bottom + gap;

      zl = Math.max(8, r.left - zonePad);
      zt = r.bottom;
      zw = r.width + zonePad * 2;
      zh = zoneDepth;
    }

    setPos({ left, top });
    setZone({ left: zl, top: zt, width: zw, height: zh });
  }, [anchorRef, gap, side, size, zoneDepth, zonePad]);

  // Arm transitions only after first compute to avoid top-left jump
  useEffect(() => {
    if (open) {
      setShouldRender(true);
      requestAnimationFrame(() => {
        compute();
        setArmed(true);
        requestAnimationFrame(() => setVisible(true));
      });
    } else {
      setVisible(false);
      setArmed(false);
      const t = setTimeout(() => setShouldRender(false), duration);
      return () => clearTimeout(t);
    }
  }, [open, duration, compute]);

  useLayoutEffect(() => { if (open) compute(); }, [open, compute]);
  useLayoutEffect(() => { if (open) compute(); }, [side, compute]);
  useLayoutEffect(() => { if (open && watchKey !== undefined) compute(); }, [watchKey, open, compute]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => compute();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open, compute]);

  if (!shouldRender) return null;

  return createPortal(
    <>
      {/* Invisible catch zone: keeps handle open when you move outside the card */}
      <div
        className="floating-handle-zone"
        style={{
          position: "fixed",
          left: zone.left, top: zone.top, width: zone.width, height: zone.height,
          zIndex: 4999, background: "transparent", pointerEvents: "auto",
        }}
        onMouseEnter={() => onEnter?.()}
        onMouseLeave={() => onLeave?.()}
        onMouseDown={(e) => e.stopPropagation()} // don’t start drags from the zone
      />
      {/* The circular handle */}
      <button
        ref={(n) => { nodeRef.current = n; if (n) requestAnimationFrame(compute); }}
        className={`floating-handle side-${side} ${armed ? "armed" : ""} ${visible ? "in" : ""}`}
        style={{ left: pos.left, top: pos.top, width: size, height: size, position: "fixed" }}
        onMouseEnter={() => onEnter?.()}
        onMouseLeave={() => onLeave?.()}
        onMouseDown={onMouseDown}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </button>
    </>,
    document.body
  );
}
