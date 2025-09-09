import { DragEndEvent, useDndMonitor, useDroppable } from '@dnd-kit/core';
import { select } from 'd3-selection';
import { zoom, ZoomTransform } from 'd3-zoom';
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { Card } from './types';
import { Draggable } from './Draggable';

type Props = {
  cards: Card[];
  setCards: (cards: Card[]) => void;
  transform: ZoomTransform;
  setTransform: (transform: ZoomTransform) => void;
};

export const Canvas = ({ cards, setCards, transform, setTransform }: Props) => {
  // Set up as a droppable target for new cards
  const { setNodeRef } = useDroppable({ id: 'canvas' });
  
  // Create a ref to the canvas element for d3-zoom
  const canvasRef = useRef<HTMLDivElement | null>(null);
  
  // Function that forwards the ref to both DndKit and our local ref
  const updateAndForwardRef = (div: HTMLDivElement) => {
    canvasRef.current = div;
    setNodeRef(div);
  };

  // Create the d3 zoom object
  const zoomBehavior = useMemo(() => {
    return zoom<HTMLDivElement, unknown>()
      .scaleExtent([0.1, 5]) // min/max zoom levels
      // Only handle multi-touch gestures and wheel events for zoom/pan
      .filter((event) => {
        // Allow wheel events only with modifier keys (Ctrl/Cmd)
        if (event.type === 'wheel') {
          return event.ctrlKey || event.metaKey;
        }
        
        // For touch events, only respond to multi-touch (2+ fingers)
        if (event.type.startsWith('touch')) {
          return event.touches && event.touches.length >= 2;
        }
        
        // For mouse events, only allow middle button or right button
        // This prevents single-left-click from panning the canvas
        return event.button === 1 || event.button === 2;
      })
      .on('start', () => {
        // Disable pointer events on card elements during zoom/pan
        const cards = document.querySelectorAll('.card');
        cards.forEach(card => {
          (card as HTMLElement).style.pointerEvents = 'none';
        });
      })
      .on('end', () => {
        // Re-enable pointer events after zoom/pan
        const cards = document.querySelectorAll('.card');
        cards.forEach(card => {
          (card as HTMLElement).style.pointerEvents = 'auto';
        });
      });
  }, []);
  
  // Update the transform when d3 zoom changes
  const updateTransform = useCallback(
    ({ transform }: { transform: ZoomTransform }) => {
      setTransform(transform);
    },
    [setTransform]
  );
  
  // Initialize d3-zoom
  useLayoutEffect(() => {
    if (!canvasRef.current) return;
    
    // Set up zoom behavior
    zoomBehavior.on('zoom', updateTransform);
    
    // Attach d3 zoom to the canvas div
    select<HTMLDivElement, unknown>(canvasRef.current).call(zoomBehavior);
    
    return () => {
      zoomBehavior.on('zoom', null);
    };
  }, [zoomBehavior, updateTransform]);

  // Update card position after drag (without using DndContext)
  const updateDraggedCardPosition = useCallback((id: string | number, deltaX: number, deltaY: number) => {
    setCards(
      cards.map((card) => {
        if (card.id === id) {
          return {
            ...card,
            coordinates: {
              x: card.coordinates.x + deltaX / (transform?.k || 1),
              y: card.coordinates.y + deltaY / (transform?.k || 1),
            },
          };
        }
        return card;
      })
    );
  }, [cards, setCards, transform]);

  return (
    <div 
      ref={updateAndForwardRef}
      className="canvas-window"
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        background: '#f5f5f5',
      }}
    >
      <div
        className="canvas"
        style={{
          position: 'absolute',
          width: '100%',
          height: '100%',
          transformOrigin: '0 0',
          transform: `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.k})`,
          touchAction: 'none', // Disable browser handling of all touch gestures
        }}
        onTouchStart={(e) => {
          // Allow multi-touch gestures for canvas panning/zooming
          if (e.touches.length >= 2) {
            e.stopPropagation();
          }
        }}
      >
        {cards.map((card) => (
          <Draggable 
            key={card.id} 
            card={card} 
            canvasTransform={transform} 
            onDragEnd={updateDraggedCardPosition}
          />
        ))}
        
        {/* Grid background */}
        <div
          style={{
            position: 'absolute',
            width: '4000px',
            height: '4000px',
            top: '-2000px',
            left: '-2000px',
            backgroundImage: 'radial-gradient(#ddd 1px, transparent 1px)',
            backgroundSize: '40px 40px',
            zIndex: -1,
          }}
        />
      </div>
    </div>
  );
};