// FloatingMenu.jsx
"use client";

import { useEffect, useLayoutEffect, useRef, useState, useCallback } from "react";
import { createPortal } from "react-dom";

export default function FloatingMenu({
  anchorRef,
  open,
  onClose,
  gap = 8,
  offsetX = 0,
  offsetY = 0,
  duration = 150,
  watchKey,
  children,
}) {
  const menuRef = useRef(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const [shouldRender, setShouldRender] = useState(open);
  const [visible, setVisible] = useState(false);
  const [side, setSide] = useState("right"); // "right" | "left"

  const compute = useCallback(() => {
    const btn = anchorRef?.current;
    const menu = menuRef.current;
    if (!btn || !menu) return;

    const rect = btn.getBoundingClientRect();
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // default: menu to the right of the anchor
    let left = rect.right + gap + offsetX;
    let top  = rect.top + offsetY;
    let openedSide = "right";

    // flip to the left if we’d overflow
    if (left + mw > vw - 8) {
      left = rect.left - mw - gap - offsetX;
      openedSide = "left";
    }
    if (top + mh > vh - 8) top = Math.max(8, vh - mh - 8);

    setPos({ left, top });
    setSide(openedSide);
  }, [anchorRef, gap, offsetX, offsetY]);

  // mount/unmount with fade
  useEffect(() => {
    if (open) {
      setShouldRender(true);
      requestAnimationFrame(() => {
        compute();
        setVisible(true);
      });
    } else {
      setVisible(false);
      const t = setTimeout(() => setShouldRender(false), duration);
      return () => clearTimeout(t);
    }
  }, [open, duration, compute]);

  // recompute after node mounts and on resize / watchKey
  const setMenuNode = useCallback((node) => {
    menuRef.current = node;
    if (node && open) requestAnimationFrame(compute);
  }, [open, compute]);

  useLayoutEffect(() => { if (open) compute(); }, [open, compute]);
  useLayoutEffect(() => { if (open && watchKey !== undefined) compute(); }, [open, watchKey, compute]);
  useEffect(() => {
    if (!open) return;
    const onResize = () => compute();
    const onKey = (e) => e.key === "Escape" && onClose?.();
    const onDown = (e) => {
      if (!menuRef.current?.contains(e.target) && !anchorRef?.current?.contains(e.target)) onClose?.();
    };
    window.addEventListener("resize", onResize);
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("resize", onResize);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open, onClose, compute, anchorRef]);

  if (!shouldRender) return null;

  return createPortal(
    <div
      ref={setMenuNode}
      className={`floating-menu ${visible ? "in" : ""} side-${side}`}
      style={{ left: pos.left, top: pos.top, position: "fixed" }}
      role="menu"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    document.body
  );
}
