import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteTitle, parseFrontMatter, slugify } from '../src/sources/markdown.js';

test('a note\'s title is its front matter title, its first heading, or its file name', () => {
  assert.equal(noteTitle('---\ntitle: Kickoff call\n---\n# Heading\n', 'acme/a.md'), 'Kickoff call');
  assert.equal(noteTitle('Some intro\n\n## Site plan ##\nText\n', 'acme/a.md'), 'Site plan');
  assert.equal(noteTitle('Just text\n', 'acme/site-rebuild.md'), 'Site Rebuild');
  assert.deepEqual(parseFrontMatter('---\nproject: "Site"\n---\nBody').data, { project: 'Site' });
});

test('slugs fold accents and punctuation', () => {
  assert.equal(slugify('  Café Déjà Vu! '), 'cafe-deja-vu');
});
