import { useDraggable } from '@dnd-kit/core';
import { Card } from './types';

type Props = {
  card: Card;
};

export const Addable = ({ card }: Props) => {
  // Hook up with DndKit for drag functionality from the tray
  const { attributes, listeners, setNodeRef } = useDraggable({
    id: card.id,
  });

  return (
    <div
      className="tray-card"
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      style={{
        background: 'white',
        padding: '12px',
        margin: '8px',
        boxShadow: '0 1px 3px rgba(0, 0, 0, 0.2)',
        borderRadius: '4px',
        cursor: 'grab',
        userSelect: 'none',
        display: 'inline-block',
      }}
    >
      {card.text}
    </div>
  );
};
