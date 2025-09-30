// Shared planning types for the assistant pipeline

export type CardId = string | number;

export type CardStyle = {
  bg?: string;
  border?: string;
  [key: string]: string | undefined;
};

export interface MindmapCard {
  id: CardId;
  text?: string;
  answer?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  model?: string;
  style?: CardStyle;
  loading?: boolean;
  isNew?: boolean;
  [key: string]: unknown;
}

export interface MindmapEdge {
  id: string;
  from: CardId;
  to: CardId;
  fromSide?: "left" | "right" | "top" | "bottom";
  toSide?: "left" | "right" | "top" | "bottom";
  [key: string]: unknown;
}

export interface ViewportState {
  x: number;
  y: number;
  zoom: number;
  [key: string]: unknown;
}

export interface MindmapState {
  cards: MindmapCard[];
  edges: MindmapEdge[];
  viewport?: ViewportState | null;
  model?: string | null;
}

export type CreateCardOp = {
  op: "create_card";
  id?: CardId;
  text?: string;
  nearCardId?: CardId;
  x?: number;
  y?: number;
  model?: string;
  side?: "top" | "right" | "bottom" | "left";
};

export type EditCardOp = {
  op: "edit_card";
  cardId: CardId;
  newText?: string;
  newAnswer?: string;
  patch?: {
    mode: "unified";
    diff: string;
  };
};

export type MoveCardOp = {
  op: "move_card";
  cardId: CardId;
  nearCardId?: CardId;
  x?: number;
  y?: number;
  side?: "top" | "right" | "bottom" | "left";
};

export type LinkCardsOp = {
  op: "link_cards";
  from: CardId;
  to: CardId;
};

export type StyleCardOp = {
  op: "style_card";
  cardId: CardId;
  style?: CardStyle;
};

export type SetModelOp = {
  op: "set_model";
  cardId: CardId;
  model: string;
};

export type DeleteCardOp = {
  op: "delete_card";
  cardId: CardId;
};

export type Op =
  | CreateCardOp
  | EditCardOp
  | MoveCardOp
  | LinkCardsOp
  | StyleCardOp
  | SetModelOp
  | DeleteCardOp;

export interface Plan {
  turnId: string;
  actions: Op[];
}

export interface SimReport {
  created: number;
  edited: number;
  moved: number;
  linked: number;
  styled: number;
  setModel: number;
}

export interface SimResult {
  ok: boolean;
  report: SimReport;
  errors?: string[];
  next: MindmapState;
  touchedCardIds: string[];
  touchedEdgeIds: string[];
}
