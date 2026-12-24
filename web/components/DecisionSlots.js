'use client';

import { createContext, useContext } from 'react';
import { createPortal } from 'react-dom';

/**
 * Where Decide pins a card's decisions, under what scrolls: `{ choices, actions }`, two elements so an agent's choices stay above the actions
 * (and are numbered first) whichever is drawn first. Outside Decide there is none, and both are drawn where they are written.
 */
export const DecisionSlots = createContext(null);

export default function Pinned({ slot, children }) {
  const slots = useContext(DecisionSlots);
  if (!slots) return children;
  return slots[slot] ? createPortal(children, slots[slot]) : null;
}
