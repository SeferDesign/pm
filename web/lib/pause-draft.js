// An unapplied hand-off (SDC brief: it is kept per client until applied). Browser only.
const key = (slug) => `pm.pause.${slug}`;

export function readPauseDraft(slug) {
  try { return JSON.parse(window.localStorage.getItem(key(slug))); } catch { return null; }
}

export function savePauseDraft(slug, draft) {
  try {
    if (draft) window.localStorage.setItem(key(slug), JSON.stringify(draft));
    else window.localStorage.removeItem(key(slug));
  } catch { /* storage off: nothing is kept */ }
}
