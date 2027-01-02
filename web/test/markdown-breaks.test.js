import assert from 'node:assert/strict';
import test from 'node:test';
import remarkLineBreaks from '../lib/markdown-breaks.js';

const text = (value) => ({ type: 'text', value });

test('every line break in a text shows as one, and code keeps its own', () => {
  const code = { type: 'code', value: 'a\nb' };
  const tree = { type: 'root', children: [{ type: 'paragraph', children: [text('one\ntwo\r\n'), { type: 'strong', children: [text('three\nfour')] }] }, code] };
  remarkLineBreaks()(tree);
  assert.deepEqual(tree.children[0].children, [
    text('one'), { type: 'break' }, text('two'), { type: 'break' },
    { type: 'strong', children: [text('three'), { type: 'break' }, text('four')] }
  ]);
  assert.deepEqual(tree.children[1], code);
});
