// Works out the next release version: YYYY.MM.NNN, where NNN counts the releases made in that month (001, 002, ...).
// The year and month are UTC. The number is one more than the highest one already tagged for the month, so deleting an
// old tag never makes a version repeat.
//
//   node scripts/next-version.mjs             prints the next version, reading the tags from `git ls-remote origin`
//   git tag | node scripts/next-version.mjs -   reads tag names (one per line) from standard input instead
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const versionPattern = /^(\d{4})\.(0[1-9]|1[0-2])\.(\d{3})$/;

export function nextVersion(tags, now = new Date()) {
  const prefix = `${now.getUTCFullYear()}.${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  let highest = 0;
  for (const tag of tags) {
    const match = versionPattern.exec(tag.trim());
    if (match && `${match[1]}.${match[2]}` === prefix) highest = Math.max(highest, Number(match[3]));
  }
  if (highest >= 999) throw new Error(`There are already ${highest} releases for ${prefix}; the version number has only three digits`);
  return `${prefix}.${String(highest + 1).padStart(3, '0')}`;
}

function tagsFromRemote() {
  const output = execFileSync('git', ['ls-remote', '--tags', '--refs', 'origin', '[0-9]*.[0-9]*.[0-9]*'], { encoding: 'utf8' });
  return output.split('\n').filter(Boolean).map((line) => line.split('\t')[1].replace('refs/tags/', ''));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tags = process.argv[2] === '-' ? (await new Response(process.stdin).text()).split('\n') : tagsFromRemote();
  console.log(nextVersion(tags));
}
