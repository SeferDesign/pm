'use client';

import { createContext, useContext, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

/**
 * Where Decide pins a card's decisions, under what scrolls: `{ choices, actions }`, two elements so an agent's choices stay above the actions
 * (and are numbered first) whichever is drawn first. Outside Decide there is none, and both are drawn where they are written.
 */
export const DecisionSlots = createContext(null);

// A phone, upright or on its side: pinned choices would leave no room to read what they answer.
const cramped = '(width < 40rem), (height < 32rem)';
const watch = (changed) => {
  const query = window.matchMedia(cramped);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};

/** Whether there is room to pin an agent's choices as well as the actions. */
export const useRoomForChoices = () => useSyncExternalStore(watch, () => !window.matchMedia(cramped).matches, () => true);

export default function Pinned({ slot, children }) {
  const slots = useContext(DecisionSlots);
  if (!slots) return children;
  return slots[slot] ? createPortal(children, slots[slot]) : null;
}
