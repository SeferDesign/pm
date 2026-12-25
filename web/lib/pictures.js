// Screenshots with their captions (SDC-303): a `Before…` and the `After…` that goes with it are shown side by side.
const side = (picture) => /^(before|after)\b[\s:,.·—–-]*(.*)$/i.exec(String(picture.alt || '').trim()); // brand-allow: parses alt text

/** The pictures in order, as groups of one, or of two for a before and its after (matched by the rest of their captions, else the only ones left). */
export function pairPictures(pictures = []) {
  const taken = new Set();
  const groups = [];
  const partner = (first) => {
    const [, word, rest] = first;
    const wanted = word.toLowerCase() === 'before' ? 'after' : 'before';
    const others = pictures.filter((item) => !taken.has(item) && side(item)?.[1].toLowerCase() === wanted);
    return others.find((item) => side(item)[2].toLowerCase() === rest.toLowerCase()) || (others.length === 1 ? others[0] : null);
  };
  for (const picture of pictures) {
    if (taken.has(picture)) continue;
    taken.add(picture);
    const found = side(picture);
    const other = found ? partner(found) : null;
    if (!other) { groups.push([picture]); continue; }
    taken.add(other);
    groups.push(found[1].toLowerCase() === 'before' ? [picture, other] : [other, picture]);
  }
  return groups;
}

/** A caption worth showing: not the placeholder a pasted or generated picture gets. */
export const captionOf = (picture) => (picture.alt && !/^(image|screenshot|picture)$/i.test(picture.alt) ? picture.alt : '');

/** Artifacts by where they came from, in the order they are listed: [{ key, name, items }]. */
export function artifactGroups(artifacts = []) {
  const groups = new Map();
  for (const item of artifacts) {
    const key = `${item.from} ${item.link || ''}`;
    if (!groups.has(key)) groups.set(key, { key, name: item.group || (item.from === 'pull_request' ? 'Pull request' : item.from === 'clickup' ? 'Attached in ClickUp' : 'Agent thread'), items: [] });
    groups.get(key).items.push(item);
  }
  return [...groups.values()];
}

/**
 * The artifacts that bear on a decision (SDC-335). While agents are asking, only what their threads and pull requests left (and what is
 * attached to the task), without the screenshots the questions already show; otherwise all of the task's. The Apple app's `deciding(_:)`.
 */
export function decisionArtifacts(artifacts, asking = []) {
  if (!asking.length) return artifacts;
  const threads = new Set(asking.map((thread) => thread.link || null));
  const pulls = new Set(asking.flatMap((thread) => [thread.pr_url, ...(thread.pulls || []).map((pull) => pull.url)]).filter(Boolean));
  const shown = new Set(asking.flatMap((thread) => (thread.question?.images || []).map((image) => image.url)));
  return artifacts.filter((item) => !(item.kind === 'image' && shown.has(item.url))
    && (item.from === 'thread' ? threads.has(item.link) : item.from === 'pull_request' ? pulls.has(item.link) : true));
}
