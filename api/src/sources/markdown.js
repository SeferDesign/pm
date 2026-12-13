// Small helpers for Markdown notes and names: slugs, a note's title (its front matter `title:`, else its first `# Heading`, else its
// file name) and front matter.
import path from 'node:path';

const frontMatterPattern = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const headingPattern = /^#{1,6}\s+(.+?)\s*#*\s*$/m;

export function slugify(value) {
  return String(value || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
}

export function titleize(slug) {
  return String(slug).replace(/[-_]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()).trim();
}

export function parseFrontMatter(text) {
  const match = text.match(frontMatterPattern);
  if (!match) return { data: {}, body: text };
  const data = {};
  for (const line of match[1].split(/\r?\n/)) {
    const pair = line.match(/^([A-Za-z_][\w-]*):\s*(.*?)\s*$/);
    if (pair) data[pair[1].toLowerCase()] = pair[2].replace(/^["']|["']$/g, '');
  }
  return { data, body: text.slice(match[0].length) };
}

/** A note's title: front matter `title:`, else its first heading, else its file name. */
export function noteTitle(text, file) {
  const { data, body } = parseFrontMatter(text);
  return data.title || body.match(headingPattern)?.[1].trim() || titleize(path.basename(file, path.extname(file)));
}
