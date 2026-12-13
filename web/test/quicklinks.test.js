import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appAware, quickLinks } from '../lib/quicklinks.js';

const project = {
  name: 'Site', github_repos: ['acme/site'],
  clickup_targets: [{ kind: 'space', id: '9', name: 'Client Space', url: 'https://app.clickup.com/777/v/o/s/9' }, { kind: 'list', id: '3' }],
  linear_targets: [{ kind: 'team', id: 'ENG', name: 'Engineering', url: 'https://linear.app/acme/team/ENG/active' }]
};

test('ClickUp and Linear links open their apps unless the browser is chosen', () => {
  assert.equal(appAware('clickup', 'https://app.clickup.com/1/v/li/2', { clickupLinks: 'app' }), 'clickup://app.clickup.com/1/v/li/2');
  assert.equal(appAware('linear', 'https://linear.app/a/team/E/active', {}), 'linear://linear.app/a/team/E/active');
  assert.equal(appAware('linear', 'https://linear.app/a', { linearLinks: 'web' }), 'https://linear.app/a');
  assert.equal(appAware('clickup', null, {}), null);
});

test('a project gets a link for its repository and each place it follows', () => {
  const found = quickLinks([project], { clickupLinks: 'app', linearLinks: 'web' });
  assert.deepEqual(found.map((item) => [item.source, item.label, item.href]), [
    ['github', 'acme/site', 'https://github.com/acme/site'],
    ['clickup', 'Client Space', 'clickup://app.clickup.com/777/v/o/s/9'],
    ['linear', 'Engineering', 'https://linear.app/acme/team/ENG/active']
  ]);
  // The list pm has not looked up yet has no address, so it has no link.
  assert.equal(found.some((item) => item.label.includes('list 3')), false);
});

test('a client\'s projects share links without repeats', () => {
  const other = { ...project, name: 'App', github_repos: ['acme/app'], clickup_targets: [project.clickup_targets[0]], linear_targets: [] };
  const client = quickLinks([project, other], {}, { prefix: true });
  assert.deepEqual(client.map((item) => item.label), ['Site: acme/site', 'Site: Client Space', 'Site: Engineering', 'App: acme/app']);
});
