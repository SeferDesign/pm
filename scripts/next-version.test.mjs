import test from 'node:test';
import assert from 'node:assert/strict';
import { nextVersion, versionPattern } from './next-version.mjs';

const at = (iso) => new Date(iso);

test('the first release of a month is 001', () => {
  assert.equal(nextVersion([], at('2026-12-06T10:00:00Z')), '2026.12.001');
  assert.equal(nextVersion(['2026.11.014', '2025.12.003'], at('2026-12-06T10:00:00Z')), '2026.12.001');
});

test('the number is one more than the highest release already made this month, zero-padded to three digits', () => {
  assert.equal(nextVersion(['2026.12.001'], at('2026-12-06T10:00:00Z')), '2026.12.002');
  assert.equal(nextVersion(['2026.12.009', '2026.12.003'], at('2026-12-31T23:59:59Z')), '2026.12.010');
  assert.equal(nextVersion(['2026.12.099'], at('2026-12-06T10:00:00Z')), '2026.12.100');
  // A deleted tag in the middle does not make a number repeat.
  assert.equal(nextVersion(['2026.12.001', '2026.12.004'], at('2026-12-06T10:00:00Z')), '2026.12.005');
});

test('single-digit months are padded and the month and year come from UTC', () => {
  assert.equal(nextVersion(['2026.03.002'], at('2026-03-01T00:00:00Z')), '2026.03.003');
  assert.equal(nextVersion(['2026.12.007'], at('2027-01-01T00:00:00Z')), '2027.01.001');
  assert.equal(nextVersion([], at('2026-12-31T23:30:00-06:00')), '2027.01.001');
});

test('tags that are not releases are ignored', () => {
  const tags = ['v2026.12.001', '2026.12.1', '2026.13.001', '2026.12.0001', 'latest', '', '1.0.0', '2026.12.002\n'];
  assert.equal(nextVersion(tags, at('2026-12-06T10:00:00Z')), '2026.12.003');
});

test('running out of three-digit numbers is an error rather than a malformed version', () => {
  assert.throws(() => nextVersion(['2026.12.999'], at('2026-12-06T10:00:00Z')), /three digits/);
});

test('the release version pattern accepts what nextVersion makes and nothing looser', () => {
  assert.match('2026.12.001', versionPattern);
  for (const bad of ['2026.12.01', '2026.1.001', '26.12.001', '2026.12.001-dev', 'v2026.12.001']) assert.doesNotMatch(bad, versionPattern);
});
