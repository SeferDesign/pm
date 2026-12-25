// The Scope a Project form, kept while you are on another page of the app. Browser only.
const key = 'pm.scope';

export function readScope() {
  try { return JSON.parse(window.sessionStorage.getItem(key)); } catch { return null; }
}

export function saveScope(value) {
  try {
    if (value) window.sessionStorage.setItem(key, JSON.stringify(value));
    else window.sessionStorage.removeItem(key);
  } catch { /* storage off: nothing is kept */ }
}

/** Changes what is kept, if anything is. */
export function patchScope(change) {
  const kept = readScope();
  if (kept) saveScope(change(kept));
}

// A create under way goes on after you leave the page: while it does, it alone writes what is kept.
let running = null;

export const scopeRun = () => running;

export function runScope(work) {
  running = work().finally(() => { running = null; });
  return running;
}
