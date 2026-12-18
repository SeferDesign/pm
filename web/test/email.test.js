import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressFull, addressName, addressNames, emailTimes, participants } from '../lib/email.js';

test('an address reads as its name, or in full with the address, or as the address alone', () => {
  assert.equal(addressName({ name: 'Dana Lee', email: 'dana@example.com' }), 'Dana Lee');
  assert.equal(addressName({ name: null, email: 'sam@example.com' }), 'sam@example.com');
  assert.equal(addressFull({ name: 'Dana Lee', email: 'dana@example.com' }), 'Dana Lee <dana@example.com>');
  assert.equal(addressFull({ name: null, email: 'sam@example.com' }), 'sam@example.com');
  assert.equal(addressNames([{ name: 'Dana', email: 'd@example.com' }, { email: 'sam@example.com' }]), 'Dana, sam@example.com');
  assert.equal(addressNames(undefined), '');
});

test('a message says when it was written, and when it arrived only if that was a different time', () => {
  const now = new Date('2026-12-18T12:00:00Z');
  const same = emailTimes({ sent_at: '2026-12-17T04:42:00Z', at: '2026-12-17T04:42:30Z' }, now);
  assert.equal(same.received, null);
  assert.match(same.sent, /^[A-Z][a-z]{2}, Dec 1[5-8], \d{1,2}:\d{2} (AM|PM)$/);
  const late = emailTimes({ sent_at: '2026-12-17T04:42:00Z', at: '2026-12-17T09:00:00Z' }, now);
  assert.notEqual(late.received, null);
  // Without a Date header, the time it arrived is the time.
  assert.deepEqual([emailTimes({ at: '2025-01-02T10:00:00Z' }, now).received, emailTimes({ at: '2025-01-02T10:00:00Z' }, now).sent.includes('2025')], [null, true]);
  assert.deepEqual(emailTimes({}, now), { sent: null, received: null });
});

test('the people in a conversation are counted once each, without you', () => {
  const messages = [
    { from_name: 'Dana', from_email: 'dana@example.com', to: [{ email: 'me@example.com' }, { email: 'sam@example.com' }], cc: [] },
    { from_name: 'Sam', from_email: 'SAM@example.com', to: [{ email: 'dana@example.com' }], cc: [{ email: 'kai@example.com' }] }
  ];
  assert.deepEqual(participants(messages, 'ME@example.com').map((address) => address.email), ['dana@example.com', 'sam@example.com', 'kai@example.com']);
});
