'use client';

import { createContext, useCallback, useContext } from 'react';
import { clock, localizeTimes } from '../lib/plan.js';

const LocaleContext = createContext(undefined);

/** The reader's language (from their browser, through the server), so times read the same on the server and in the browser. */
export function LocaleProvider({ locale, children }) {
  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>;
}

export const useLocale = () => useContext(LocaleContext);

/** `clock(text)` in the reader's own format: "8:50 PM", "8:50 pm" or "20:50", as their locale writes it. */
export function useClock() {
  const locale = useLocale();
  return useCallback((text) => clock(text, locale), [locale]);
}

/** `localizeTimes(text)` in the reader's own format: for sentences that mention a time ("it's already 21:47"). */
export function useLocalized() {
  const locale = useLocale();
  return useCallback((text) => localizeTimes(text, locale), [locale]);
}
