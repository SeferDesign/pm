// What you typed in a note that pm has not saved yet, kept in this browser as you type. A note is saved a moment after you stop; if that
// fails (pm is unreachable, you are signed out) or the tab closes first, the text is still here and comes back when the note opens.
// The Apple app keeps the same (NoteDrafts.swift).

const keyFor = (id) => `pm-note-draft:${id}`;
const browserStorage = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };

/** Keeps `text`, typed on top of the note's version `baseVersion`, so a note that changed elsewhere meanwhile is caught as a conflict. */
export function storeDraft(id, text, baseVersion, storage = browserStorage()) {
  try { storage?.setItem(keyFor(id), JSON.stringify({ text, baseVersion, saved: Date.now() })); } catch { /* full or private: the autosave is still there */ }
}

/** `{ text, baseVersion }`, or null when nothing is kept. */
export function loadDraft(id, storage = browserStorage()) {
  try {
    const draft = JSON.parse(storage?.getItem(keyFor(id)) ?? 'null');
    return draft && typeof draft.text === 'string' && Number.isInteger(draft.baseVersion) ? { text: draft.text, baseVersion: draft.baseVersion } : null;
  } catch { return null; }
}

export function clearDraft(id, storage = browserStorage()) {
  try { storage?.removeItem(keyFor(id)); } catch { /* nothing to clear */ }
}

/** Seconds to wait before the `attempt`th try (from 0) at saving again after a failure: 5, 10, 20, 40, then a minute. */
export const retryDelay = (attempt) => Math.min(60, 5 * 2 ** Math.max(0, attempt));
