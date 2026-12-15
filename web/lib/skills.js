/** Suggesting skills while you type a message to an agent: `/` starts a name, as in Claude Code. */

/**
 * The `/name` being typed at the caret: a slash at the start of the text or after a space or line break, and what follows it up to the
 * caret. Null when the caret is not in one (so a path such as `src/app` or a URL is left alone).
 */
export function skillToken(text, caret) {
  const before = text.slice(0, caret);
  const at = before.search(/(^|\s)\/[\w.:-]*$/);
  if (at < 0) return null;
  const start = before[at] === '/' ? at : at + 1;
  return { start, end: caret, query: before.slice(start + 1) };
}

/** The skills that fit what was typed after the slash: names starting with it first, then names that hold it, then descriptions that do. */
export function matchSkills(skills, query, limit = 8) {
  const needle = query.toLowerCase();
  const rank = (skill) => {
    const name = skill.name.toLowerCase();
    // A plugin's skill (`figma:figma-use`) also answers to the part after the colon.
    if (name.startsWith(needle) || name.split(':').pop().startsWith(needle)) return 0;
    if (name.includes(needle)) return 1;
    // A word or two is enough to look in descriptions; one letter would match nearly all of them.
    return needle.length >= 3 && (skill.description || '').toLowerCase().includes(needle) ? 2 : 3;
  };
  return skills.map((skill) => [skill, rank(skill)]).filter(([, rating]) => rating < 3).sort((a, b) => a[1] - b[1] || a[0].name.localeCompare(b[0].name)).slice(0, limit).map(([skill]) => skill);
}

/** The text with the typed `/query` replaced by `/name ` and where the caret goes. */
export function applySkill(text, token, skill) {
  const inserted = `/${skill.name} `;
  const after = text.slice(token.end).replace(/^ /, '');
  return { text: `${text.slice(0, token.start)}${inserted}${after}`, caret: token.start + inserted.length };
}
