"use client";

import { useEffect, useRef, useState } from "react";
import { PanelLeft, LogOut, Settings, SquarePen } from "lucide-react";

type SidebarProps = {
  collapsed: boolean;
  onToggle: () => void;
  maps: { id: string; title?: string }[];
  activeId?: string | null;
  onSelect?: (id: string) => void;
  userName?: string | null;
  userPhotoURL?: string | null;
  onSignOut?: () => void; // <-- add this
  onCreateNew?: () => void; // <-- NEW
  onOpenSettings?: () => void; // <-- NEW

};

function Avatar({ name = "Guest", photoURL }: { name?: string | null; photoURL?: string | null }) {
  const [imgOk, setImgOk] = useState(!!photoURL);
  const initial = (name?.trim()?.split(/\s+/)[0]?.[0] ?? "G").toUpperCase();
  const src = photoURL ? photoURL.replace(/=s\d+-c$/, "=s128-c") : undefined;
  return (
    <div className="avatar" aria-label={`${name} avatar`}>
      {src && imgOk ? (
        <img className="avatar-img" src={src} alt={name ?? "User avatar"} onError={() => setImgOk(false)} />
      ) : (
        <div className="avatar-fallback" aria-hidden>{initial}</div>
      )}
    </div>
  );
}

export default function Sidebar({
  onOpenSettings,
  collapsed, onToggle, maps = [], activeId, onSelect,
  userName = "Guest", userPhotoURL, onSignOut, onCreateNew,
}: SidebarProps) {
  const stateClass = collapsed ? "sidebar--closed" : "sidebar--open";

  // Drop-up menu state/refs
  const [menuOpen, setMenuOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement|null>(null);
  const menuRef = useRef<HTMLDivElement|null>(null);

  // Close on click outside / ESC
  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (!menuOpen) return;
      const t = e.target as Node;
      if (menuRef.current?.contains(t)) return;
      if (btnRef.current?.contains(t)) return;
      setMenuOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  return (
    <aside className={`sidebar ${stateClass}`} role="navigation" aria-label="Sidebar">
      {/* Header */}
      <div className="sidebar-header">
        <button
          className="collapse-btn"
          onClick={onToggle}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand" : "Collapse"}
        >
          <PanelLeft size={18} />
        </button>
      </div>

      {/* Scrollable content */}
      <div className="sidebar-scroll">
        <div className="sidebar-top">
          {/* NEW: Create button */}
          <button
            className="sidebar-cta"
            onClick={onCreateNew}
            aria-label="Create a new mindmap"
          >
            <SquarePen />
            <span className='create-btn-text'>New mindmap</span>
          </button>

          {/* List of maps */}
          {maps.map(m => (
            <button
              key={m.id}
              className={`sidebar-row ${activeId === m.id ? "is-active" : ""}`}
              onClick={() => onSelect?.(m.id)}
            >
              <span>{m.title || "Untitled"}</span>
            </button>
          ))}

          {maps.length === 0 && <div className="sidebar-empty">No mindmaps yet</div>}
        </div>
      </div>

      {/* Footer with account pill + drop-up (keep your existing markup/styles) */}
      <div className="sidebar-footer">
<button
  ref={btnRef}
  type="button"
  className="sidebar-user"
  aria-label="Account"
  aria-haspopup="menu"
  aria-expanded={menuOpen}
  onClick={() => setMenuOpen(v => !v)}   // <-- toggle!
>
  <Avatar name={userName} photoURL={userPhotoURL ?? undefined} />
  <div className="user-meta">
    <div className="user-name">{userName || "Guest"}</div>
    <div className="user-plan">Free</div>
  </div>
</button>

        {/* Drop-up menu */}
        <div
          ref={menuRef}
          className={`account-menu ${menuOpen ? "in" : ""}`}
          role="menu"
          aria-label="Account menu"
        >
          <div className="menu-section">
            <button className="menu-btn" role="menuitem" onClick={onOpenSettings}>
              <Settings className="menu-icon" />
              <span className="menu-label">Settings</span>
            </button>
          </div>
          <div className="menu-sep"></div>
          <div className="menu-section">
            <button
              className="menu-btn menu-btn--danger"
              role="menuitem"
              onClick={() => { setMenuOpen(false); onSignOut?.(); }}
            >
              <LogOut className="menu-icon" />
              <span className="menu-label">Sign out</span>
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
