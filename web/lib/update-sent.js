import { apiFetch } from './client-api.js';

/** Records that a client's update went out: copying its summary is taken for sending it. Never fails the copy it follows. */
export const markUpdateSent = (slug) => apiFetch(`/clients/${encodeURIComponent(slug)}/update-sent`, { method: 'POST' }).catch(() => {});

/**
 * Copies a client's weekly summary and records it as sent. The text is handed to the clipboard as a promise where the browser takes one:
 * Safari only lets a click write to it if the write starts at once.
 */
export async function copyWeeklySummary(slug) {
  const text = apiFetch(`/clients/${encodeURIComponent(slug)}/summary?days=7`).then((found) => found.markdown);
  if (window.ClipboardItem && navigator.clipboard.write) {
    await navigator.clipboard.write([new window.ClipboardItem({ 'text/plain': text.then((value) => new Blob([value], { type: 'text/plain' })) })]);
  } else {
    await navigator.clipboard.writeText(await text);
  }
  await markUpdateSent(slug);
}
