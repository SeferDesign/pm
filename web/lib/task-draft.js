// A New task form closed without making the task (SDC-251): what was typed is kept, and the next plain New task starts from it. A form
// started from a selection or a comment (text handed to it) is its own thing: it neither reads the draft nor changes it.

export const draftKey = 'pm.newTaskDraft';

/** True when the title or description has any text: a form with only options chosen is not worth keeping. */
export function hasText(draft) {
  return Boolean(draft && (String(draft.title ?? '').trim() || String(draft.body ?? '').trim()));
}

/** The kept draft, or null (none, unreadable, or with no text). `storage` is `window.localStorage`. */
export function readDraft(storage) {
  try {
    const draft = JSON.parse(storage.getItem(draftKey));
    return hasText(draft) ? draft : null;
  } catch { return null; }
}

/** Keeps `draft` for the next time, or forgets the old one when it has no text. */
export function saveDraft(storage, draft) {
  try {
    if (hasText(draft)) storage.setItem(draftKey, JSON.stringify(draft));
    else storage.removeItem(draftKey);
  } catch { /* remembering is a convenience */ }
}

export function clearDraft(storage) {
  try { storage.removeItem(draftKey); } catch { /* as above */ }
}
