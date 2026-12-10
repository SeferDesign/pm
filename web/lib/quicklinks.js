// The links that take you straight to a project's or client's things: its repository, its ClickUp and Linear places,
// and its notes. Built from what pm already knows, so there is nothing to keep up to date.

const hostOf = (url) => String(url).replace(/^https?:\/\//, '');

/** A web link to ClickUp or Linear, as the desktop app's scheme when that is how links are set to open. */
export function appAware(source, url, links) {
  if (!url) return null;
  if (source === 'clickup' && (links?.clickupLinks || 'app') === 'app') return `clickup://${hostOf(url)}`;
  if (source === 'linear' && (links?.linearLinks || 'app') === 'app') return `linear://${hostOf(url)}`;
  return url;
}

const targetName = (target) => target.name || `${target.kind} ${target.id}`;

/**
 * Quick links for one project (or, with several, a client's projects): `entities` are projects with `github_repos`,
 * `clickup_targets`, `linear_targets` and the notes path they use. `notesUrl(path)` gives a notes document's link in the
 * notes app, and `notesTab` is where a notes folder is shown instead.
 */
export function quickLinks(entities, links, { notesUrl, notesTab, prefix = false } = {}) {
  const found = [];
  const seen = new Set();
  const add = (item) => {
    if (!item.href || seen.has(item.href)) return;
    seen.add(item.href);
    found.push(item);
  };
  for (const entity of entities) {
    const label = (text) => (prefix && entity.name ? `${entity.name}: ${text}` : text);
    for (const repo of entity.github_repos || (entity.github_repo ? [entity.github_repo] : [])) add({ source: 'github', label: label(repo), href: `https://github.com/${repo}`, external: true });
    for (const target of entity.clickup_targets || []) {
      const href = appAware('clickup', target.url, links);
      add({ source: 'clickup', label: label(targetName(target)), href, external: !href?.startsWith('clickup://') });
    }
    for (const target of entity.linear_targets || []) {
      const href = appAware('linear', target.url, links);
      add({ source: 'linear', label: label(targetName(target)), href, external: !href?.startsWith('linear://') });
    }
    for (const target of entity.jira_targets || []) add({ source: 'jira', label: label(targetName(target)), href: target.url, external: true });
    const notes = entity.notes_path;
    if (notes) {
      const isDocument = /\.md$/i.test(notes);
      const href = isDocument ? notesUrl?.(notes) : notesTab;
      add({ source: 'markdown', label: label(notes.split('/').pop().replace(/\.md$/i, '')), href, external: false });
    }
  }
  return found;
}
