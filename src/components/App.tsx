import { DndContext, DragEndEvent, DragOverlay, Over, UniqueIdentifier } from '@dnd-kit/core';
import { zoomIdentity, ZoomTransform } from 'd3-zoom';
import { useEffect, useState } from 'react';
import { Addable } from './Addable';
import { Canvas } from './Canvas';
import { GestureIndicator } from './GestureIndicator';
import { Card, Coordinates } from './types';

// Calculate the position on canvas for a newly dropped card
const calculateCanvasPosition = (
  initialRect: DOMRect,
  over: Over,
  delta: { x: number; y: number },
  transform: ZoomTransform
): Coordinates => ({
  x: (initialRect.left + delta.x - (over?.rect?.left || 0) - transform.x) / transform.k,
  y: (initialRect.top + delta.y - (over?.rect?.top || 0) - transform.y) / transform.k,
});

export const App = () => {
  // State for cards on the canvas
  const [cards, setCards] = useState<Card[]>([
    { id: 'existing-card', coordinates: { x: 100, y: 100 }, text: 'Drag me around!' },
  ]);

  // State for cards available in the tray
  const trayCards: Card[] = [
    { id: 'new-text', coordinates: { x: 0, y: 0 }, text: 'Text Note' },
    { id: 'new-idea', coordinates: { x: 0, y: 0 }, text: 'New Idea' },
    { id: 'new-task', coordinates: { x: 0, y: 0 }, text: 'Task' },
  ];

  // Track currently dragged tray card
  const [draggedTrayCardId, setDraggedTrayCardId] = useState<UniqueIdentifier | null>(null);
  
  // Track canvas transform (pan and zoom)
  const [transform, setTransform] = useState<ZoomTransform>(zoomIdentity);
  
  // Gesture indicator state
  const [showGestureHelp, setShowGestureHelp] = useState(true);
  const [currentGesture, setCurrentGesture] = useState<'one-finger' | 'two-finger' | 'pinch' | null>(null);
  
  // Show gesture help initially, then hide after some time
  useEffect(() => {
    const timer = setTimeout(() => {
      setShowGestureHelp(false);
    }, 5000);
    
    return () => clearTimeout(timer);
  }, []);
  
  // Listen for touch events to show gesture tips
  useEffect(() => {
    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        setCurrentGesture('one-finger');
      } else if (e.touches.length === 2) {
        // Calculate initial distance to detect if it's a pinch or pan
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const initialDistance = Math.sqrt(dx * dx + dy * dy);
        
        // Store the initial distance to detect pinch later
        (window as any).initialTouchDistance = initialDistance;
        setCurrentGesture('two-finger');
      }
      setShowGestureHelp(true);
    };
    
    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        // Calculate current distance to detect if it's a pinch
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const currentDistance = Math.sqrt(dx * dx + dy * dy);
        
        // If distance changed significantly, it's a pinch
        const initialDistance = (window as any).initialTouchDistance || 0;
        if (Math.abs(currentDistance - initialDistance) > 10) {
          setCurrentGesture('pinch');
        }
      }
    };
    
    const handleTouchEnd = () => {
      setTimeout(() => {
        setShowGestureHelp(false);
        setCurrentGesture(null);
        delete (window as any).initialTouchDistance;
      }, 1500);
    };
    
    document.addEventListener('touchstart', handleTouchStart);
    document.addEventListener('touchmove', handleTouchMove);
    document.addEventListener('touchend', handleTouchEnd);
    
    return () => {
      document.removeEventListener('touchstart', handleTouchStart);
      document.removeEventListener('touchmove', handleTouchMove);
      document.removeEventListener('touchend', handleTouchEnd);
    };
  }, []);

  // Add a dragged card from tray to canvas
  const addDraggedTrayCardToCanvas = ({ over, active, delta }: DragEndEvent) => {
    setDraggedTrayCardId(null);
    
    // Only proceed if dropped on canvas
    if (over?.id !== 'canvas') return;
    if (!active.rect.current.initial) return;
    
    // Create unique ID for the new card
    const newId = `${active.id}-${Date.now()}`;
    
    // Find the template card from tray
    const trayCard = trayCards.find(card => card.id === active.id);
    if (!trayCard) return;
    
    // Add new card to canvas
    setCards([
      ...cards,
      {
        id: newId,
        coordinates: calculateCanvasPosition(
          active.rect.current.initial,
          over,
          delta,
          transform
        ),
        text: trayCard.text,
      },
    ]);
  };

  return (
    <div className="app-container">
      <DndContext
        onDragStart={({ active }) => setDraggedTrayCardId(active.id)}
        onDragEnd={addDraggedTrayCardToCanvas}
      >
        {/* Canvas for cards */}
        <div style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
          <Canvas cards={cards} setCards={setCards} transform={transform} setTransform={setTransform} />
        </div>
        
        {/* Tray of draggable templates */}
        <div className="tray">
          <div style={{ marginBottom: '8px', fontWeight: 'bold' }}>Drag items to canvas</div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: '12px' }}>
            {trayCards.map((trayCard) => (
              <Addable key={trayCard.id} card={trayCard} />
            ))}
          </div>
        </div>
        
        {/* Gesture indicator tooltip */}
        <GestureIndicator 
          visible={showGestureHelp} 
          gestureType={currentGesture} 
        />
        
        {/* Overlay that shows while dragging from tray */}
        <DragOverlay
          style={{
            transformOrigin: 'top left',
            transform: `scale(${transform.k})`,
            zIndex: 2000,
          }}
        >
          {draggedTrayCardId ? (
            <div
              style={{
                background: 'white',
                padding: '16px',
                borderRadius: '4px',
                boxShadow: '0 3px 10px rgba(0, 0, 0, 0.3)',
                minWidth: '150px',
                maxWidth: '300px',
              }}
            >
              {trayCards.find(card => card.id === draggedTrayCardId)?.text || ''}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
};