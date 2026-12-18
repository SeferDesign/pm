// The newest release of pm on GitHub, so the clients (`pm`, the Mac and iPhone app) can say when they are behind it.
//
// The repository comes from GITHUB_REPOSITORY (`owner/name`), which the cloud deploy sets for the API and a local .env can; with
// none the answer is null and clients say nothing. It is read through GitHub's public API without a token, at most once every
// five minutes, and only because an app is open on someone's screen (`current({ refresh: true })`, from a pulse that says
// `viewing=1`): a Mac that sleeps, or an app that is closed or in the background, asks for nothing, so nothing is read for it.
// A read never makes a request wait: a request gets what was read last (null until the first read finishes) and starts a new
// read when that one is old. A request that is not from a screen (`pm status`) gets what is known and starts nothing. A failed
// read keeps what was known and is tried again on the next request after a minute.
//
// One exception to "never makes a request wait": `check()` is someone clicking the build's own number to ask for a newer one (SDC-260).
// It reads now, whatever the age of the last read or a failure before it, and answers when GitHub has. To keep one person from
// spending GitHub's unauthenticated allowance, a read under ten seconds old is reused.
const fiveMinutes = 5 * 60 * 1000;
const retryAfterFailure = 60 * 1000;
const checkAgainAfter = 10 * 1000;
const releasePattern = /^[0-9]{4}\.(0[1-9]|1[0-2])\.[0-9]{3}$/;

export function createLatestRelease({ fetch = globalThis.fetch, repository = process.env.GITHUB_REPOSITORY, now = () => Date.now(), ttlMs = fiveMinutes } = {}) {
  const repo = /^[\w.-]+\/[\w.-]+$/.test(repository ?? '') ? repository : null;
  let latest = null;
  let readAt = null;
  let nextTry = 0;
  let reading = null;

  async function read() {
    try {
      const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'pm' },
        signal: AbortSignal.timeout(5000)
      });
      if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
      const release = await response.json();
      const version = String(release.tag_name ?? '');
      // Only numbered releases count: a draft, a pre-release or a hand-made tag that is not YYYY.MM.NNN says nothing about the builds.
      latest = releasePattern.test(version) ? { version, url: String(release.html_url ?? `https://github.com/${repo}/releases/tag/${version}`), published_at: release.published_at ?? null } : null;
      readAt = now();
      return true;
    } catch {
      nextTry = now() + retryAfterFailure;
      return false;
    } finally {
      reading = null;
    }
  }

  return {
    /** `{ version, url, published_at }`, or null when the repository is not known or nothing has been read yet. `refresh` lets a request that comes from an open screen start a new read when the last is old. */
    current({ refresh = false } = {}) {
      if (refresh && repo && !reading && now() >= nextTry && (readAt === null || now() - readAt > ttlMs)) reading = read();
      return latest;
    },
    /** A check someone asked for: reads now (unless a read is under way, or finished in the last ten seconds) and resolves with `{ release, ok }`: the newest release (or what was known), and whether GitHub could be read. `release` is null when the repository is not known. */
    async check() {
      if (!repo) return { release: null, ok: false };
      if (!reading && (readAt === null || now() - readAt > checkAgainAfter)) reading = read();
      const ok = reading ? await reading : true;
      return { release: latest, ok };
    },
    /** Resolves when a read that is under way has finished (for tests). */
    settled: async () => { await reading; }
  };
}
