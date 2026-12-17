import { test } from 'node:test';
import assert from 'node:assert/strict';
import { retainerOutlook, retainerSummary } from '../lib/retainer.js';

const item = (extra) => ({ available: true, pace: 'on_track', over: false, warning: null, retainer_minutes: 1200, projected_minutes: 1200, ...extra });

test('the outlook says where the period ends at this pace, over or short of the retainer', () => {
  assert.equal(retainerOutlook(item({ projected_minutes: 1800 })), 'Heading for 30h, 10h over');
  assert.equal(retainerOutlook(item({ projected_minutes: 450 })), 'Heading for 7h 30m of 20h');
});

test('the summary counts the ones behind pace, heading for an overrun and unread', () => {
  assert.equal(retainerSummary([item(), item()]), '2 retainers, all on track.');
  assert.equal(retainerSummary([item({ pace: 'behind' }), item({ pace: 'ahead', warning: 'overrun' }), item({ available: false })]), '3 retainers: 1 behind pace, 1 heading for an overrun, 1 Biz could not read.');
  // Already over is not also "behind"; one retainer reads singular.
  assert.equal(retainerSummary([item({ over: true, pace: 'ahead', warning: 'overrun' })]), '1 retainer: 1 heading for an overrun.');
});
