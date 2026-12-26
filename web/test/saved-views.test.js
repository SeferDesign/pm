import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sidebarViews } from '../lib/saved-views.js';

test('only a view set to hide, and known to list nothing, is marked empty', () => {
  const views = [{ id: 'a', hide_when_empty: true }, { id: 'b', hide_when_empty: true }, { id: 'c' }, { id: 'd', hide_when_empty: true }];
  const counted = [{ id: 'a', count: 0 }, { id: 'b', count: 2 }, { id: 'c', count: 0 }, { id: 'd', count: null }];
  assert.deepEqual(sidebarViews(views, counted).map((view) => view.empty), [true, false, false, false]);
  assert.deepEqual(sidebarViews(views, undefined).map((view) => view.empty), [false, false, false, false]);
});
