import { useDraggable } from '@dnd-kit/core';
import { useRef } from 'react';
import { Card } from './types';
import { ZoomTransform } from 'd3-zoom';
import React from 'react';

type Props = {
  card: Card;
  canvasTransform?: ZoomTransform;
  onDragEnd?: (id: string | number, deltaX: number, deltaY: number) => void;
};

export const Draggable = ({ card, canvasTransform, onDragEnd }: Props) => {
  // Reference to track if we're currently in a drag operation
  const isDraggingRef = useRef(false);
  const scale = canvasTransform?.k || 1;

  // Use DndKit's useDraggable
  const { attributes, listeners, setNodeRef, transform } = useDraggable({
    id: card.id,
  });

  // Style to apply correct positioning
  const style: React.CSSProperties = {
    position: 'absolute',
    top: card.coordinates.y * scale,
    left: card.coordinates.x * scale,
    width: 300,
    height: 100,
    background: '#fff',
    borderRadius: 4,
    boxShadow: transform 
      ? '0 3px 10px rgba(0,0,0,0.3)' 
      : '0 1px 4px rgba(0,0,0,0.2)',
    padding: 16,
    fontSize: 16,
    fontFamily: 'Arial, Helvetica, sans-serif',
    cursor: 'grab',
    touchAction: 'none',
    transform: transform
      ? `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${scale})`
      : `scale(${scale})`,
    transformOrigin: 'top left',
    userSelect: 'none',
    zIndex: transform ? 1000 : 1,
    willChange: 'transform',
  };

  // Custom pointer down handler to ensure we capture the events correctly
  const handlePointerDown = (e: React.PointerEvent) => {
    // Make sure the browser doesn't try to handle this as a scroll or text selection
    e.preventDefault();
    // Stop propagation to prevent canvas from getting the event
    e.stopPropagation();
    // Mark that we're dragging this element
    isDraggingRef.current = true;
    // Call DndKit's pointer handler
    listeners?.onPointerDown?.(e);
  };

  // Handle drag end, convert relative transform into absolute coordinates update
  const handleDragEnd = () => {
    if (transform && onDragEnd && isDraggingRef.current) {
      const deltaX = transform.x / scale;
      const deltaY = transform.y / scale;
      if (Math.abs(deltaX) > 0 || Math.abs(deltaY) > 0) {
        onDragEnd(card.id, deltaX, deltaY);
        isDraggingRef.current = false;
      }
    }
  };

  return (
    <div
      className="card"
      ref={setNodeRef}
      style={style}
      {...attributes}
      onPointerDown={handlePointerDown}
      onPointerUp={handleDragEnd}
    >
      <div className="drag-indicator" style={{ pointerEvents: 'none' }}>
        <span className="material-symbols-outlined" style={{ fontSize: '20px' }}>drag_indicator</span>
      </div>
      {card.text}
    </div>
  );
};