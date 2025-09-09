import { UniqueIdentifier } from '@dnd-kit/core';

export interface Coordinates {
  x: number;
  y: number;
}

export interface Card {
  id: UniqueIdentifier;
  coordinates: Coordinates;
  text: string;
}
