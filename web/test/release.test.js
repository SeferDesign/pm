import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDevelopmentBuild, releaseCheckResult } from '../lib/release.js';

test('a release is behind only when a newer numbered release is out', () => {
  assert.equal(releaseCheckResult('2026.12.090', { version: '2026.12.092' }), 'behind');
  assert.equal(releaseCheckResult('2026.11.999', { version: '2026.12.001' }), 'behind');
  assert.equal(releaseCheckResult('2026.12.092', { version: '2026.12.092' }), 'current');
  assert.equal(releaseCheckResult('2026.12.093', { version: '2026.12.092' }), 'current');
  assert.equal(releaseCheckResult('2027.01.001', { version: '2026.12.092' }), 'current');
});

test('anything that is not two numbered releases says nothing', () => {
  assert.equal(releaseCheckResult('2026.12.092', null), 'unknown');
  assert.equal(releaseCheckResult('2026.12.092', { version: 'v2' }), 'unknown');
  assert.equal(releaseCheckResult('dev-1a2b3c4', { version: '2026.12.092' }), 'unknown');
  assert.equal(isDevelopmentBuild('dev-1a2b3c4') && isDevelopmentBuild('dev') && !isDevelopmentBuild('2026.12.092'), true);
});
