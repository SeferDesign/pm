import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchSkills, skillToken, applySkill } from '../lib/skills.js';

test('a skill is being typed after a slash at the start or after whitespace, and nowhere else', () => {
  assert.deepEqual(skillToken('/sim', 4), { start: 0, end: 4, query: 'sim' });
  assert.deepEqual(skillToken('/', 1), { start: 0, end: 1, query: '' });
  assert.deepEqual(skillToken('then run /figma:fi', 18), { start: 9, end: 18, query: 'figma:fi' });
  assert.deepEqual(skillToken('one\n/pm', 7), { start: 4, end: 7, query: 'pm' });
  // The caret decides: in the middle of a word, only what is before it counts.
  assert.deepEqual(skillToken('/simplify now', 4), { start: 0, end: 4, query: 'sim' });
  assert.equal(skillToken('/simplify now', 13), null);
  assert.equal(skillToken('see src/app', 11), null);
  assert.equal(skillToken('https://example.com', 19), null);
  assert.equal(skillToken('', 0), null);
});

test('skills are matched by the start of their name first, then by what they hold', () => {
  const skills = [
    { name: 'simplify', description: 'Review changed code for reuse' },
    { name: 'figma:figma-use', description: 'Use Figma' },
    { name: 'pm', description: 'Talk to pm, the task manager' },
    { name: 'code-review', description: 'Review the diff' },
    { name: 'loop', description: 'Run a prompt on an interval' }
  ];
  const names = (query, limit) => matchSkills(skills, query, limit).map((skill) => skill.name);
  assert.deepEqual(names(''), ['code-review', 'figma:figma-use', 'loop', 'pm', 'simplify']);
  assert.deepEqual(names('s'), ['simplify', 'figma:figma-use']);
  assert.deepEqual(names('FIG'), ['figma:figma-use']);
  // After a plugin's colon too.
  assert.deepEqual(names('figma-u'), ['figma:figma-use']);
  assert.deepEqual(names('review'), ['code-review', 'simplify']);
  assert.deepEqual(names('nothing'), []);
  assert.deepEqual(names('', 2), ['code-review', 'figma:figma-use']);
});

test('choosing a skill puts its name where the slash was, and a space after', () => {
  const token = skillToken('please /sim and push', 11);
  assert.deepEqual(applySkill('please /sim and push', token, { name: 'simplify' }), { text: 'please /simplify and push', caret: 17 });
  assert.deepEqual(applySkill('/', { start: 0, end: 1, query: '' }, { name: 'pm' }), { text: '/pm ', caret: 4 });
});
