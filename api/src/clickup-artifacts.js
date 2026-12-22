// What is attached to a ClickUp task (SDC-315): its pictures, its other files (video, audio, documents) and its links (in the description
// and its website fields). Read live when the task's page opens: only ClickUp's one-task answer lists attachments, and their addresses are
// signed, so none of it is kept in pm.
import { isArtifactLink, linksIn } from './artifact-links.js';
import { clickupAuthorization } from './sources/clickup.js';

export const clickupArtifactLimit = 40;
// The pictures every client can draw; the rest (SVG, HEIC, TIFF) are listed as files.
const pictureTypes = /^image\/(png|jpe?g|gif|webp|avif|bmp)$/i;
const pictureNames = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;
const clickupFiles = /(^|\.)clickup-attachments\.com$/i;
// The names ClickUp gives a pasted picture say nothing: no caption for those.
const pastedName = /^(image|screenshot)( ?\(\d+\)| \d+)?\.\w+$/i;

const addressOf = (value) => {
  try {
    const url = new URL(String(value || ''));
    return ['http:', 'https:'].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
};

/** One attachment as an artifact, or null when it is gone or has no web address. */
function artifactOf(attachment, { own }) {
  if (!attachment || attachment.deleted || attachment.hidden || attachment.is_folder) return null;
  const url = addressOf(attachment.url);
  if (!url) return null;
  const title = String(attachment.title || '').trim().slice(0, 200);
  const mimetype = String(attachment.mimetype || '').toLowerCase() || null;
  if (mimetype ? pictureTypes.test(mimetype) : pictureNames.test(url.pathname)) return { kind: 'image', url: url.href, alt: pastedName.test(title) ? '' : title };
  // Something attached from elsewhere (not a file ClickUp holds) with no file type is a link.
  if (!mimetype && !attachment.extension && !clickupFiles.test(url.hostname) && isArtifactLink(url.href, { own })) return { kind: 'link', url: url.href, title };
  // `view=open` opens the file in the browser instead of downloading it.
  return { kind: 'file', url: addressOf(attachment.url_w_query)?.href || url.href, title: title || 'File', mimetype, size: Number(attachment.size) || null };
}

/** The artifacts in ClickUp's answer for one task: [{ kind: 'image' | 'file' | 'link', url, … }], each address once. */
export function clickupArtifactsIn(task, { own = [] } = {}) {
  const fields = task?.custom_fields || [];
  // A Files field holds attachments of its own.
  const attached = [...(task?.attachments || []), ...fields.filter((field) => field.type === 'attachment' && Array.isArray(field.value)).flatMap((field) => field.value)];
  const files = attached.sort((one, other) => (Number(one?.date) || 0) - (Number(other?.date) || 0)).map((item) => artifactOf(item, { own })).filter(Boolean);
  const websites = fields.filter((field) => field.type === 'url' && typeof field.value === 'string' && isArtifactLink(field.value, { own }))
    .map((field) => ({ kind: 'link', url: addressOf(field.value).href, title: String(field.name || '').slice(0, 200) }));
  // Links to the attachments themselves are already listed.
  const written = linksIn(task?.markdown_description || task?.description || task?.text_content, { own })
    .filter((link) => !clickupFiles.test(new URL(link.url).hostname))
    .map((link) => ({ kind: 'link', ...link }));
  const seen = new Set();
  return [...files, ...websites, ...written].filter((item) => !seen.has(item.url) && seen.add(item.url)).slice(0, clickupArtifactLimit);
}

export async function readClickupArtifacts(taskId, { token, fetch = globalThis.fetch, own = [] }) {
  const response = await fetch(`https://api.clickup.com/api/v2/task/${encodeURIComponent(taskId)}?include_markdown_description=true`, {
    headers: { Authorization: clickupAuthorization(token) },
    signal: AbortSignal.timeout(20_000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(`ClickUp ${taskId}: ${data?.err || `HTTP ${response.status}`}`), { status: response.status });
  return clickupArtifactsIn(data, { own });
}
