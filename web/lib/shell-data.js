/**
 * What the layout needs from the API before it can draw the shell: the session and, for someone signed in, their preferences.
 * Both are asked for at once, so the preferences cost no round trip of their own. They are only asked of someone with a session
 * cookie, and their answer is ignored unless the session says they are signed in. `get`, `token` and `locale` are the readers in
 * lib/api.js; they are passed in so a test can stand in for them.
 *
 * `attentionCount` is how many things need the person now (the sidebar's Needs Me, greyed while it is 0), and `attentionProjects` how many of
 * them are each project's ({ project id: count }, beside a pinned project). It is
 * asked for the same way, as a count alone, and only when `today` (a day, "2026-12-14") is given.
 */
export async function readShellData({ get, token, locale, today }) {
  const [session, language, asked, attention] = await Promise.all([
    get('/auth/session'),
    locale(),
    Promise.resolve(token()).then((value) => (value ? get('/preferences') : {})),
    Promise.resolve(token()).then((value) => (value && today ? get(`/attention?today=${today}&summary=true`) : {}))
  ]);
  const signedIn = Boolean(session.data?.user);
  return { session, locale: language, preferences: signedIn ? asked : {}, attentionCount: signedIn ? Number(attention.data?.count) || 0 : 0, attentionProjects: (signedIn && attention.data?.projects) || {} };
}
