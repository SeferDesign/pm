'use client';

import Markdown from './LazyMarkdown.js';

/**
 * What a Markdown field shows when its eye is on: the text as it will read, or "Nothing written yet." The one preview every editor
 * (a description, a comment, a note) uses, so a change to how Markdown looks is made once, in Markdown.js. Takes the props of Markdown.
 */
export default function MarkdownPreview({ value, ...props }) {
  return value.trim() ? <Markdown {...props}>{value}</Markdown> : <p className="text-sm text-muted-foreground">Nothing written yet.</p>;
}
