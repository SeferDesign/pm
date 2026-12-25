import test from 'node:test';
import assert from 'node:assert/strict';
import { noteSyncMark, notesSyncLine } from '../lib/notes-sync.js';

const now = Date.parse('2026-12-09T12:00:00Z');
const online = { online: true };
const at = '2026-12-09T11:50:00Z';

test('the notes sync line says whether the Mac copy is in step, waiting, failing or not being kept', () => {
  assert.equal(notesSyncLine({ agent: { online: false }, last: null }, now).tone, 'idle');
  assert.match(notesSyncLine({ agent: { online: false }, last: { ok: true, at } }, now).text, /Mac helper offline.*10 minutes ago/);
  assert.equal(notesSyncLine({ agent: online, last: null }, now).tone, 'idle');
  assert.deepEqual(notesSyncLine({ agent: online, last: { ok: false, at, error: 'the folder is missing' } }, now), { tone: 'bad', text: 'The last sync failed 10 minutes ago: the folder is missing' });
  assert.match(notesSyncLine({ agent: online, last: { ok: true, at }, waiting: 1 }, now).text, /^1 note is waiting/);
  assert.match(notesSyncLine({ agent: online, last: { ok: true, at }, waiting: 3 }, now).text, /^3 notes are waiting/);
  const skipped = [{ path: "What's next?.md", reason: 'A note path is a relative .md file' }, { path: 'Big.md', reason: 'it is over 1 MB' }];
  assert.deepEqual(notesSyncLine({ agent: online, last: { ok: true, at, skipped }, waiting: 0 }, now), { tone: 'warn', text: "2 files are not syncing: What's next?.md and 1 more. The other notes are in step." });
  assert.match(notesSyncLine({ agent: online, last: { ok: true, at, skipped: skipped.slice(0, 1) } }, now).text, /^1 file is not syncing: What's next\?\.md\. The other/);
  assert.deepEqual(notesSyncLine({ agent: online, last: { ok: true, at }, waiting: 0 }, now), { tone: 'ok', text: 'In step with your Mac, 10 minutes ago.' });
});

test('a note\'s mark is a conflict copy, waiting for the Mac, on the Mac, or nothing when it is not known', () => {
  assert.equal(noteSyncMark({ conflict_copy: true, mac_sync: 'synced' }).text, 'Conflict copy');
  assert.equal(noteSyncMark({ mac_sync: 'waiting' }).text, 'Waiting for Mac');
  assert.equal(noteSyncMark({ mac_sync: 'synced' }).text, 'On your Mac');
  assert.equal(noteSyncMark({ mac_sync: null }), null);
});
