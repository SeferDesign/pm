import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commentDraft, commentText, withoutLeadIn } from '../lib/comment-draft.js';

const research = 'The AI finished researching this task. Here is what it found:\n\n---\n\n## Use **Postgres**\n\nIt has [better JSON](https://example.com) support.\n\n---\n\n_Start a reply with `/ai` to ask the AI more._';

test('the AI\'s lead-in and reply hint are not part of a task made from its comment', () => {
  assert.equal(commentText(research), '## Use **Postgres**\n\nIt has [better JSON](https://example.com) support.');
  // A mention the source put before it (GitHub's @login) is lead-in too.
  assert.equal(commentText('@dana The AI replied:\n\n---\n\nYes.\n\n---\n\n_Start a reply with `/ai` to ask the AI more._'), 'Yes.');
  assert.equal(commentText('  Please look at the cache.  '), 'Please look at the cache.');
});

test('the title is the first line without its Markdown, cut at a word', () => {
  assert.deepEqual(commentDraft(research), { title: 'Use Postgres', body: '## Use **Postgres**\n\nIt has [better JSON](https://example.com) support.' });
  assert.equal(commentDraft('- [ ] Rename the `config` file\n- Other').title, 'Rename the config file');
  const long = commentDraft(`${'word '.repeat(40)}end`).title;
  assert.ok(long.length <= 101 && long.endsWith('…'), long);
  assert.equal(commentDraft('   ').title, '');
});

test('the AI\'s comment is shown without its lead-in, but keeps its reply hint', () => {
  assert.equal(withoutLeadIn(`@rob\n\n${research}`), '## Use **Postgres**\n\nIt has [better JSON](https://example.com) support.\n\n---\n\n_Start a reply with `/ai` to ask the AI more._');
  assert.equal(withoutLeadIn('Looks fine to me.'), 'Looks fine to me.');
});

test('the lead-in of the AI\'s design comment goes too', () => {
  const design = 'The AI finished the design work on this task. Here is what it made:\n\n---\n\nA [pricing frame](https://doop.example/c/1).\n\n---\n\n_Start a reply with `/ai` to ask the AI more._';
  assert.equal(commentText(`@rob\n\n${design}`), 'A [pricing frame](https://doop.example/c/1).');
});
