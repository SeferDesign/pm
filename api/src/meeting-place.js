// Which client or project a calendar event is probably for, from its title, the invitation's text and the guests' email domains.
// The same rules as the Mac app's `MeetingMatcher` (apple/PM/Mac/CallTranscription/CTMeetingSuggestions.swift), here so the web and
// the Apple app agree on what to prefill. It says nothing when two clients are as likely as each other.

/** Email providers that say nothing about who the guest works for. */
const personalDomains = new Set(['gmail', 'googlemail', 'outlook', 'hotmail', 'live', 'msn', 'yahoo', 'icloud', 'me', 'mac', 'aol', 'proton', 'protonmail', 'fastmail', 'hey', 'zoho']);

/** Lowercase words only, padded with spaces so a whole phrase can be found with `includes`. */
export function words(text) {
  const folded = String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return ` ${folded.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
}

/** Whether the phrase (at least `minimum` letters, so "Apps" is a name but "me" is not) appears whole in the words. */
function has(haystack, phrase, minimum) {
  const wanted = words(phrase);
  return wanted.length - 2 >= minimum && haystack.includes(wanted);
}

/** The best of the title (6) and the invitation's text (3) for any of the names. */
function score(names, title, text, minimum) {
  let best = { points: 0, reason: null };
  const add = (points, reason) => { if (points > best.points) best = { points, reason }; };
  for (const name of names) {
    if (has(title, name, minimum)) add(6, `“${name}” is in the title`);
    else if (has(text, name, minimum)) add(3, `the invitation mentions “${name}”`);
  }
  return best;
}

const squash = (text) => words(text).replace(/ /g, '');

/** What a guest's address says about the client: its domain (acme in dana@acme.example) is the client's name or slug. */
function domainScore(client, guests) {
  const names = new Set([squash(client.name), squash(client.slug), squash(String(client.name).split(/\s+/)[0])].filter((name) => name.length >= 4));
  for (const guest of guests) {
    const domain = String(guest.email || '').split('@')[1]?.toLowerCase();
    if (!domain) continue;
    const labels = domain.split('.').slice(0, -1);
    if (labels.some((label) => !personalDomains.has(label) && names.has(label))) return { points: 5, reason: `a guest's email is at ${domain}` };
  }
  return { points: 0, reason: null };
}

/**
 * The client (and project) an event is for: `{ client: slug, project: id | null, reason }`, or null when nothing is clear.
 * `clients` have `name`, `slug`, `status`; `projects` have `id`, `name`, `client_slug`.
 */
export function placeFor(event, clients, projects) {
  const title = words(event.title);
  const text = words(event.description);
  const guests = event.attendees || [];
  const found = [];
  for (const client of clients.filter((item) => (item.status || 'active') !== 'done')) {
    let own = score([client.name, String(client.slug).replace(/-/g, ' ')], title, text, 3);
    const byDomain = domainScore(client, guests);
    if (byDomain.points > own.points) own = byDomain;
    // A project counts when it is named in the title and no other of the client's is named as well.
    const named = projects.filter((item) => item.client_slug === client.slug)
      .map((item) => ({ project: item, ...score([item.name], title, text, 4) }))
      .filter((item) => item.points >= 5)
      .sort((a, b) => b.points - a.points);
    const pick = named.length && (named.length < 2 || named[1].points < named[0].points) ? named[0] : null;
    const total = own.points + (pick?.points ?? 0);
    if (total < 5) continue;
    found.push({ client, total, project: pick?.project ?? null, reason: [own.reason, pick?.reason].filter(Boolean).join('; ') });
  }
  found.sort((a, b) => b.total - a.total);
  const top = found[0];
  if (!top || (found.length > 1 && found[1].total >= top.total)) return null;
  return { client: top.client.slug, project: top.project?.id ?? null, reason: top.reason.charAt(0).toUpperCase() + top.reason.slice(1) };
}
