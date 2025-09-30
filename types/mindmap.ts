export type CardId = string;

export interface CardBehavior {
  isVisible?: boolean;           // in viewport
  isExpanded?: boolean;          // expanded vs collapsed
  isSelected?: boolean;          // focused/selected
  interactedAt?: any | null;     // Client Timestamp (for arrays) | null
  isPinned?: boolean;            // user pinned open
}

export interface MindmapCard {
  id: CardId;
  // EXISTING FIELDS (KEEP): x,y,w,h,text,answer,model,parent,isNew,loading,style,createdAt, etc.
  // Additive behavior flags (optional to preserve back-compat):
  isVisible?: boolean;
  isExpanded?: boolean;
  isSelected?: boolean;
  interactedAt?: any | null;
  isPinned?: boolean;
}

export interface BehaviorEvent {
  id: string;                    // client-generated id
  type: string;                  // Event types: expand|collapse|pin|unpin|edit|delete|restore|color_change|style_change|model_change|create|move|resize|select|deselect|link_add|link_remove|zoom|pan|undo|redo|view_in|view_out
  cardId?: CardId;
  at: any;                       // serverTimestamp()
  meta?: Record<string, any>;    // Additional context (old_value, new_value, coordinates, etc.)
}

export interface BehaviorLogDoc {
  events: BehaviorEvent[];       // capped to last 10
  updatedAt?: any;               // serverTimestamp()
}
