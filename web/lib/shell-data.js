/**
 * What the layout needs from the API before it can draw the shell: the session and, for someone signed in, their preferences.
 * Both are asked for at once, so the preferences cost no round trip of their own. They are only asked of someone with a session
 * cookie, and their answer is ignored unless the session says they are signed in. `get`, `token` and `locale` are the readers in
 * lib/api.js; they are passed in so a test can stand in for them.
 *
 * `attention` says whether anything needs the person now (a task overdue or in review: the sidebar's Needs My Attention). It is asked
 * for the same way, one task at most, and only when `today` (a day, "2026-12-14") is given.
 */
export async function readShellData({ get, token, locale, today }) {
  const [session, language, asked, attention] = await Promise.all([
    get('/auth/session'),
    locale(),
    Promise.resolve(token()).then((value) => (value ? get('/preferences') : {})),
    Promise.resolve(token()).then((value) => (value && today ? get(`/tasks?attention=true&today=${today}&limit=1`) : {}))
  ]);
  const signedIn = Boolean(session.data?.user);
  return { session, locale: language, preferences: signedIn ? asked : {}, needsAttention: signedIn && Array.isArray(attention.data) && attention.data.length > 0 };
}
