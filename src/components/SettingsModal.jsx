"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  X,
  User,
  Palette,
  MousePointer2,
  SlidersHorizontal,
  Database,
} from "lucide-react";

export default function SettingsModal({ open, onClose }) {
  const [mounted, setMounted] = useState(false);
  const [tab, setTab] = useState("account"); // account | appearance | behavior | customize | data
  const [modelMode, setModelMode] = useState(false);

  useEffect(() => setMounted(true), []);

  // lock scroll while open
  useEffect(() => {
    if (!open) return;
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => (document.documentElement.style.overflow = prev);
  }, [open]);

  if (!open || !mounted) return null;

  const NavItem = ({ id, icon: Icon, children }) => (
    <button
      className={`settings-nav-item ${tab === id ? "is-active" : ""}`}
      onClick={() => setTab(id)}
    >
      <Icon size={18} />
      <span>{children}</span>
    </button>
  );

  const Row = ({ title, subtitle, right }) => (
    <div className="settings-row">
      <div className="settings-row-text">
        <div className="settings-row-title">{title}</div>
        {subtitle && <div className="settings-row-sub">{subtitle}</div>}
      </div>
      <div className="settings-row-right">{right}</div>
    </div>
  );

  const Toggle = ({ checked, onChange }) => (
    <label className="toggle">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange?.(e.target.checked)}
      />
      <span className="slider" />
    </label>
  );

  const Content = () => {
    switch (tab) {
      case "account":
        return (
          <>
            <Row
              title={
                <div className="acct">
                  <img
                    className="acct-avatar"
                    src="/avatar.png"
                    alt=""
                    onError={(e) => (e.currentTarget.style.visibility = "hidden")}
                  />
                  <div>
                    <div className="acct-name">Your Name</div>
                    <div className="acct-email">you@example.com</div>
                  </div>
                </div>
              }
              right={<button className="pill-btn">Manage</button>}
            />
            <Row
              title="Get Pro"
              subtitle="Fewer limits, more capability"
              right={<button className="pill-btn">Upgrade</button>}
            />
            <Row
              title="Language"
              right={<button className="pill-btn">Change</button>}
            />
            <Row
              title="Use Model Mode Selector"
              subtitle="Choose between individual models or simplified modes"
              right={<Toggle checked={modelMode} onChange={setModelMode} />}
            />
          </>
        );

      case "appearance":
        return (
          <>
            <Row
              title="Theme"
              subtitle="Light / Dark / System"
              right={<button className="pill-btn">Change</button>}
            />
            <Row
              title="Compact mode"
              subtitle="Reduce paddings and spacing"
              right={<Toggle checked={false} onChange={() => {}} />}
            />
          </>
        );

      case "behavior":
        return (
          <>
            <Row
              title="Auto-run title for new maps"
              subtitle="Generate a title the first time you type"
              right={<Toggle checked={true} onChange={() => {}} />}
            />
            <Row
              title="Smart zoom on open"
              subtitle="Center the first card when opening a map"
              right={<Toggle checked={true} onChange={() => {}} />}
            />
          </>
        );

      case "customize":
        return (
          <>
            <Row
              title="Default model"
              subtitle="Used for new cards"
              right={<button className="pill-btn">gpt-5</button>}
            />
            <Row
              title="Card style"
              subtitle="Default background & border"
              right={<button className="pill-btn">Edit</button>}
            />
          </>
        );

      case "data":
        return (
          <>
            <Row
              title="Export mindmap"
              subtitle="Download a JSON of the current map"
              right={<button className="pill-btn">Export</button>}
            />
            <Row
              title="Clear cached vectors"
              subtitle="Remove local vector cache; cloud index preserved"
              right={<button className="pill-btn pill-danger">Clear</button>}
            />
          </>
        );

      default:
        return null;
    }
  };

  const ui = (
    <div
      className="modal-overlay blur"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="settings-modal" role="document">
        <div className="settings-head">
          <h2>Settings</h2>
          <button className="modal-x" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="settings-body">
          <nav className="settings-nav">
            <NavItem id="account" icon={User}>Account</NavItem>
            <NavItem id="appearance" icon={Palette}>Appearance</NavItem>
            <NavItem id="behavior" icon={MousePointer2}>Behavior</NavItem>
            <NavItem id="customize" icon={SlidersHorizontal}>Customize</NavItem>
            <NavItem id="data" icon={Database}>Data Controls</NavItem>
          </nav>

          <section className="settings-content">
            <Content />
          </section>
        </div>
      </div>
    </div>
  );

  return createPortal(ui, document.body);
}
