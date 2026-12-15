/**
 * What the layout needs from the API before it can draw the shell: the session and, for someone signed in, their preferences.
 * Both are asked for at once, so the preferences cost no round trip of their own. They are only asked of someone with a session
 * cookie, and their answer is ignored unless the session says they are signed in. `get`, `token` and `locale` are the readers in
 * lib/api.js; they are passed in so a test can stand in for them.
 */
export async function readShellData({ get, token, locale }) {
  const [session, language, asked] = await Promise.all([
    get('/auth/session'),
    locale(),
    Promise.resolve(token()).then((value) => (value ? get('/preferences') : {}))
  ]);
  return { session, locale: language, preferences: session.data?.user ? asked : {} };
}
