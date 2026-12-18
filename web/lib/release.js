// Numbered releases are YYYY.MM.NNN (api/src/release.js). A development build ("dev", "dev-<commit>") is not one.
export const isDevelopmentBuild = (version) => /^dev(-|$)/.test(version);

const numbers = (version) => (/^\d{4}\.\d{2}\.\d{3}$/.test(version ?? '') ? version.split('.').map(Number) : null);

/** What a click on the release number found: `behind` (a newer release is out), `current`, or `unknown` (GitHub could not be read, or the server does not say). */
export function releaseCheckResult(running, latest) {
  const ours = numbers(running);
  const newest = numbers(latest?.version);
  if (!ours || !newest) return 'unknown';
  for (let index = 0; index < 3; index += 1) {
    if (ours[index] !== newest[index]) return ours[index] < newest[index] ? 'behind' : 'current';
  }
  return 'current';
}
