import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestedAgentType } from '../lib/agent-types.js';

test('the button offers the type of agent last used, where it can be used', () => {
  assert.equal(suggestedAgentType({ last: 'research', canCode: true, canResearch: true }), 'research');
  assert.equal(suggestedAgentType({ last: 'coding', canCode: true, canResearch: true }), 'coding');
  // Nothing started yet: coding where there is a folder, research where there is none.
  assert.equal(suggestedAgentType({ last: null, canCode: true, canResearch: true }), 'coding');
  assert.equal(suggestedAgentType({ last: null, canCode: false, canResearch: true }), 'research');
  // What was last used but cannot be used here gives way.
  assert.equal(suggestedAgentType({ last: 'coding', canCode: false, canResearch: true }), 'research');
  assert.equal(suggestedAgentType({ last: 'research', canCode: true, canResearch: false }), 'coding');
  assert.equal(suggestedAgentType({ last: null, canCode: false, canResearch: false }), null);
});
