import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeSourceLink, pmLink, taskLinkId } from '../lib/task-links.js';

const origin = 'https://pm.example.com';

test('a link to a pm task gives the task id', () => {
  assert.equal(taskLinkId('https://pm.example.com/tasks/51', origin), 51);
  assert.equal(taskLinkId('https://pm.example.com/tasks/51/', origin), 51);
  assert.equal(taskLinkId('/tasks/51', origin), 51);
  assert.equal(taskLinkId('/tasks/51#notes', null), 51);
});

test('any of the addresses pm is known by counts', () => {
  const origins = ['http://localhost:9102', 'https://pm.example.com'];
  assert.equal(taskLinkId('https://pm.example.com/tasks/51', origins), 51);
  assert.equal(taskLinkId('http://localhost:9102/tasks/7', origins), 7);
  assert.equal(taskLinkId('https://elsewhere.example.com/tasks/51', origins), null);
});

test('other links are not task links', () => {
  assert.equal(taskLinkId('https://other.example.com/tasks/51', origin), null);
  assert.equal(taskLinkId('https://pm.example.com/tasks', origin), null);
  assert.equal(taskLinkId('https://pm.example.com/tasks/51/edit', origin), null);
  assert.equal(taskLinkId('https://pm.example.com/projects/51', origin), null);
  assert.equal(taskLinkId('https://pm.example.com/tasks/51', null), null);
  assert.equal(taskLinkId('not a link', origin), null);
  assert.equal(taskLinkId(undefined, origin), null);
});

test('links to issues at their sources are worth looking up, others are not', () => {
  for (const link of ['https://github.com/acme/site/issues/7', 'https://github.com/acme/site/pull/7', 'https://linear.app/acme/issue/SDC-71/chips', 'https://app.clickup.com/t/86bd8kfy4', 'https://acme.atlassian.net/browse/WEB-3']) {
    assert.equal(looksLikeSourceLink(link), true, link);
  }
  for (const link of ['https://github.com/acme/site', 'https://github.com/acme/site/issues', 'https://linear.app/acme/team/SDC', 'https://example.com/docs', 'mailto:me@example.com', 'nope']) {
    assert.equal(looksLikeSourceLink(link), false, link);
  }
});

test('links to pm clients and projects are found too', () => {
  assert.deepEqual(pmLink('https://pm.example.com/clients/acme-co', origin), { kind: 'client', ref: 'acme-co' });
  assert.deepEqual(pmLink('/clients/acme-co/', null), { kind: 'client', ref: 'acme-co' });
  assert.deepEqual(pmLink('https://pm.example.com/projects/7', origin), { kind: 'project', ref: 7 });
  assert.deepEqual(pmLink('https://pm.example.com/tasks/51', origin), { kind: 'task', ref: 51 });
  // The pages that make one, other pages of a client, and other sites are not links to a client.
  assert.equal(pmLink('https://pm.example.com/clients/new', origin), null);
  assert.equal(pmLink('https://pm.example.com/projects/new', origin), null);
  assert.equal(pmLink('https://pm.example.com/clients/acme/edit', origin), null);
  assert.equal(pmLink('https://other.example.com/clients/acme', origin), null);
  assert.equal(pmLink('https://pm.example.com/clients/acme', null), null);
});

test('a link to a pm note, client or project is a pm link too', () => {
  assert.deepEqual(pmLink('https://pm.example.com/notes/4', origin), { kind: 'note', ref: 4 });
  assert.deepEqual(pmLink('/notes/4', null), { kind: 'note', ref: 4 });
  assert.equal(pmLink('https://pm.example.com/notes/new', origin), null);
  assert.deepEqual(pmLink('https://pm.example.com/clients/acme-co', origin), { kind: 'client', ref: 'acme-co' });
});
