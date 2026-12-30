// A client's short name (SDC-389): two or three letters or digits, unique among clients, shown where the whole name doesn't fit. pm picks one from
// the name when a client is made ("Blue River Bakery" is BRB); it can be changed, and stays when the client is renamed.

const pattern = /^[A-Z0-9]{2,3}$/;
// What a company's name ends with that says nothing about which company it is.
const suffixes = new Set(['llc', 'inc', 'ltd', 'llp', 'pllc', 'plc', 'corp', 'gmbh']);
const small = new Set(['a', 'an', 'and', 'of', 'the']);
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/** An abbreviation as typed ("brb "), as pm accepts one, or null. */
export function normalizeAbbreviation(value) {
  const found = String(value ?? '').trim().toUpperCase();
  return pattern.test(found) ? found : null;
}

function wordsOf(name) {
  const words = String(name ?? '').normalize('NFKD').replace(/[̀-ͯ'’]/g, '').split(/[^A-Za-z0-9]+/).filter(Boolean);
  while (words.length > 1 && suffixes.has(words.at(-1).toLowerCase())) words.pop();
  const meaningful = words.filter((word) => !small.has(word.toLowerCase()));
  return (meaningful.length > 1 ? meaningful : words).map((word) => word.toUpperCase());
}

/** What the name could be shortened to, best first. */
function* candidates(words) {
  const letters = words.join('');
  if (words.length > 1) {
    const initials = words.map((word) => word[0]).join('');
    yield initials.slice(0, 3);
    // Taken: the first two words' initials, with more of either word.
    for (const next of words[1].slice(1)) yield initials.slice(0, 2) + next;
    for (const next of words[0].slice(1)) yield words[0][0] + next + words[1][0];
  } else {
    yield letters.slice(0, 3);
  }
  // Then the first letter with later letters of the name, in order: three, then two.
  for (let second = 1; second < letters.length; second += 1) {
    for (let third = second + 1; third < letters.length; third += 1) yield letters[0] + letters[second] + letters[third];
  }
  for (const next of letters.slice(1)) yield letters[0] + next;
  const first = letters[0] ?? 'C';
  for (const second of alphabet) yield first + second;
  for (const second of alphabet) for (const third of alphabet) yield first + second + third;
}

/** An abbreviation for `name` that is none of `taken`. */
export function deriveAbbreviation(name, taken = []) {
  const used = new Set([...taken].map((item) => String(item ?? '').toUpperCase()));
  for (const candidate of candidates(wordsOf(name))) {
    if (pattern.test(candidate) && !used.has(candidate)) return candidate;
  }
  return null;
}
