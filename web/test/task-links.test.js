import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isBareLink, taskLinkId } from '../lib/task-links.js';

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

test('only a link whose text is its address becomes a chip', () => {
  assert.equal(isBareLink('https://pm.example.com/tasks/51', 'https://pm.example.com/tasks/51'), true);
  assert.equal(isBareLink('', 'https://pm.example.com/tasks/51'), true);
  assert.equal(isBareLink('the login fix', 'https://pm.example.com/tasks/51'), false);
});
