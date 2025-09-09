"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { Ellipsis } from 'lucide-react';
import { Plus, Search, MessageCircle, X, ArrowUp } from "lucide-react";
import EditableCard from "./EditableCard";

export default function Home() {
  // Card state
const [cards, setCards] = useState([
  { id: 1, x: 250, y: 300, text: "" },
  { id: 2, x: 600, y: 300, text: "" },
]);




const [searching, setSearching] = useState(false);
const searchRef = useRef(null);

const [chatting, setChatting] = useState(false);
const chatInputRef = useRef(null);

const openSearch = () => setSearching(true);
const closeSearch = () => setSearching(false);

const openChat = () => { setChatting(true); setSearching(false); };
const closeChat = () => setChatting(false);

// focus input when search opens; Esc closes
useEffect(() => {
  if (searching && searchRef.current) searchRef.current.focus();
  const onKey = (e) => { if (e.key === "Escape") closeSearch(); };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}, [searching]);

const onSearch = (e) => {
  e.preventDefault();
  const q = searchRef.current?.value?.trim();
  if (!q) return;
  // TODO: wire your search(q)
  closeSearch();
};




useEffect(() => {
  if (chatting && chatInputRef.current) chatInputRef.current.focus();
  const onKey = (e) => { if (e.key === "Escape") closeChat(); };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}, [chatting]);

const onSendChat = (e) => {
  e.preventDefault();
  const msg = chatInputRef.current?.value?.trim();
  if (!msg) return;
  // TODO: send to LLM + update canvas based on response
  chatInputRef.current.value = "";
};

  // Canvas ref
  const canvasRef = useRef(null);

  const isDraggingRef = useRef(false);
  const draggedCardRef = useRef(null);
  const lastPanPositionRef = useRef({ x: 0, y: 0 });
  const initialTouchDistanceRef = useRef(null);

  const [editingId, setEditingId] = useState(null); // <-- JS version


  // Canvas transform state
  const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });

  // Handle canvas pan by middle/right click drag (optional, can remove this)
  const isPanningRef = useRef(false);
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

      setTransform((prev) => ({
        ...prev,
        x: prev.x + dx,
        y: prev.y + dy,
      }));

      lastPanPositionRef.current = { x: e.clientX, y: e.clientY };
    }
  };
  const handleCanvasMouseUp = () => {
    isPanningRef.current = false;
  };

  // Handle wheel - two-finger pan or pinch zoom (Ctrl/Meta + wheel)
  const handleWheel = useCallback(
    (e) => {
      if (!canvasRef.current) return;
      if (e.ctrlKey || e.metaKey) {
        // Pinch zoom with Ctrl/Meta key pressed
        e.preventDefault();

        const rect = canvasRef.current.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;

        const delta = -e.deltaY * 0.01;
        const newScale = Math.min(Math.max(transform.scale + delta, 0.1), 5);
        const scaleFactor = newScale / transform.scale;

        const newX = mouseX - (mouseX - transform.x) * scaleFactor;
        const newY = mouseY - (mouseY - transform.y) * scaleFactor;

        setTransform({
          x: newX,
          y: newY,
          scale: newScale,
        });
      } else {
        // Two finger drag pan
        e.preventDefault();

        setTransform((prev) => ({
          ...prev,
          x: prev.x - e.deltaX,
          y: prev.y - e.deltaY,
        }));

        lastPanPositionRef.current = {
          x: transform.x - e.deltaX,
          y: transform.y - e.deltaY,
        };
      }
    },
    [transform]
  );

  // Handle mouse drag for cards
  const handleCardMouseDown = (e, card) => {
    e.stopPropagation();
    isDraggingRef.current = true;
    draggedCardRef.current = {
      id: card.id,
      offsetX: (e.clientX - transform.x) / transform.scale - card.x,
      offsetY: (e.clientY - transform.y) / transform.scale - card.y,
    };
  };

  useEffect(() => {
    const handleGlobalMouseMove = (e) => {
      if (isDraggingRef.current && draggedCardRef.current) {
        const newX = (e.clientX - transform.x) / transform.scale - draggedCardRef.current.offsetX;
        const newY = (e.clientY - transform.y) / transform.scale - draggedCardRef.current.offsetY;

        setCards((cards) =>
          cards.map((card) =>
            card.id === draggedCardRef.current.id ? { ...card, x: newX, y: newY } : card
          )
        );
      }
    };

    const handleGlobalMouseUp = () => {
      isDraggingRef.current = false;
      draggedCardRef.current = null;
    };

    window.addEventListener("mousemove", handleGlobalMouseMove);
    window.addEventListener("mouseup", handleGlobalMouseUp);

    return () => {
      window.removeEventListener("mousemove", handleGlobalMouseMove);
      window.removeEventListener("mouseup", handleGlobalMouseUp);
    };
  }, [transform, setCards]);

  // Handle touch gestures for pinch zoom and pan
  const handleTouchStart = useCallback((e) => {
    if (e.touches.length === 2) {
      const touch1 = e.touches[0];
      const touch2 = e.touches[1];
      const dx = touch1.clientX - touch2.clientX;
      const dy = touch1.clientY - touch2.clientY;
      initialTouchDistanceRef.current = Math.sqrt(dx * dx + dy * dy);
      lastPanPositionRef.current = {
        x: (touch1.clientX + touch2.clientX) / 2,
        y: (touch1.clientY + touch2.clientY) / 2,
      };
      e.preventDefault();
    }
  }, []);

  const handleTouchMove = useCallback(
    (e) => {
      if (e.touches.length === 2 && canvasRef.current) {
        e.preventDefault();
        const touch1 = e.touches[0];
        const touch2 = e.touches[1];
        const dx = touch1.clientX - touch2.clientX;
        const dy = touch1.clientY - touch2.clientY;
        const newDistance = Math.sqrt(dx * dx + dy * dy);
        const midX = (touch1.clientX + touch2.clientX) / 2;
        const midY = (touch1.clientY + touch2.clientY) / 2;

        if (initialTouchDistanceRef.current) {
          const zoomFactor = newDistance / initialTouchDistanceRef.current;
          const rect = canvasRef.current.getBoundingClientRect();
          const mouseX = midX - rect.left;
          const mouseY = midY - rect.top;

          const newScale = Math.min(Math.max(transform.scale * zoomFactor, 0.1), 5);
          const scaleFactor = newScale / transform.scale;

          const newX = mouseX - (mouseX - transform.x) * scaleFactor;
          const newY = mouseY - (mouseY - transform.y) * scaleFactor;
          const panDx = midX - lastPanPositionRef.current.x;
          const panDy = midY - lastPanPositionRef.current.y;

          setTransform({
            x: newX + panDx,
            y: newY + panDy,
            scale: newScale,
          });

          initialTouchDistanceRef.current = newDistance;
          lastPanPositionRef.current = { x: midX, y: midY };
        }
      }
    },
    [transform]
  );

  const handleTouchEnd = useCallback(() => {
    isPanningRef.current = false;
    initialTouchDistanceRef.current = null;
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    canvas.addEventListener("touchstart", handleTouchStart, { passive: false });
    canvas.addEventListener("touchmove", handleTouchMove, { passive: false });
    canvas.addEventListener("touchend", handleTouchEnd);

    // Add wheel listener with passive: false for pinch-zoom prevention
    canvas.addEventListener("wheel", handleWheel, { passive: false });

    return () => {
      canvas.removeEventListener("touchstart", handleTouchStart);
      canvas.removeEventListener("touchmove", handleTouchMove);
      canvas.removeEventListener("touchend", handleTouchEnd);
      canvas.removeEventListener("wheel", handleWheel);
    };
  }, [handleTouchStart, handleTouchMove, handleTouchEnd, handleWheel]);

  const handleAddCard = () => {
    if (!canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const centerX = (rect.width / 2 - transform.x) / transform.scale;
    const centerY = (rect.height / 2 - transform.y) / transform.scale;
    setCards((cards) => [
      ...cards,
      { id: Date.now(), x: centerX, y: centerY, text: "New card" },
    ]);
  };


  
  return (
    <main className="app">
      <div
        ref={canvasRef}
        className="canvas canvas-view"
        onMouseDown={handleCanvasMouseDown}
        onMouseMove={handleCanvasMouseMove}
        onMouseUp={handleCanvasMouseUp}
      >
        <div
          className="transform-container"
          style={{
            transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`
          }}
        >
        {cards.map((card) => (
  <EditableCard
    key={card.id}
    card={card}
    editingId={editingId}
    setEditingId={setEditingId}
    setCards={setCards}
    handleCardMouseDown={handleCardMouseDown}
    transformKey={`${transform.x}|${transform.y}|${transform.scale}`}
  />
))}

        </div>
      </div>

   {/* TOOL DOCK */}
   <div className={`dock ${searching || chatting ? "dock--out" : "dock--in"}`}>
  <button className="bar-btn" onClick={handleAddCard}><Plus /></button>
  <button className="bar-btn" onClick={() => setSearching(true)}><Search /></button>
  <button className="bar-btn" onClick={openChat}><MessageCircle /></button>
</div>


{/* SEARCH BAR */}
<form className={`dock-search ${searching ? "dock-search--in" : "dock-search--out"}`} onSubmit={onSearch}>
  <Search className="dock-search-icon" aria-hidden />
  <input ref={searchRef} className="dock-search-input" placeholder="Search your canvas..." />
  <button type="button" className="dock-search-close" onClick={() => setSearching(false)} aria-label="Close search">
    <X />
  </button>
</form>


{/* CHAT PANEL */}
<form
  className={`dock-chat ${chatting ? "dock-chat--in" : "dock-chat--out"}`}
  onSubmit={onSendChat}
  aria-hidden={!chatting}
  aria-label="Chat with canvas"
>
  {/* Header row */}
  <div className="dock-chat-head">
    <MessageCircle className="dock-chat-icon" aria-hidden />
    <button
      type="button"
      className="dock-chat-close"
      onClick={closeChat}
      aria-label="Close chat"
    >
      <X />
    </button>
  </div>

  <div className="dock-chat-log">
  <div className="chat-message user">
    I want to see how it would look if we were to remove the "what if" nodes.
  </div>
  <div className="chat-message ai">
    I'll remove the "what if" nodes and see how it looks without them for you now.
  </div>
</div>


  

  {/* Composer */}
  <div className="chat-editor" onClick={() => chatInputRef.current?.focus()}>
  <textarea
    ref={chatInputRef}
    className="chat-editor-input"
    placeholder="Type a message…"
    rows={1}
    onInput={(e) => {
      const el = e.currentTarget;
      el.style.height = "0px";                                 // autosize
      el.style.height = Math.min(el.scrollHeight, 6 * 22 + 24) + "px";
      // mark single vs multi-line on the wrapper (no React state)
      el.parentElement?.setAttribute(
        "data-multi",
        el.scrollHeight > 34 ? "1" : "0"
      );
    }}
    onKeyDown={(e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        onSendChat(e);
      }
    }}
  />
  <button
    type="submit"
    className="chat-editor-send"
    aria-label="Send"
    onClick={onSendChat}
  >
    <ArrowUp size={18} />
  </button>
</div>
</form>



    </main>
  );
}
