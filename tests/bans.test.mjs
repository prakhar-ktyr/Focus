import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultBans,
  domains,
  appIDs,
  normalizeSite,
  validateBans,
  includesSite,
} from '../dist/extension/bans.js';
import { initial, update } from '../dist/extension/policy.js';

test('presets target named services and other browsers, leaving everything else open', () => {
  const sites = domains(defaultBans());
  for (const host of [
    'x.com',
    'twitter.com',
    'old.reddit.com',
    'instagram.com',
    'facebook.com',
    'm.youtube.com',
    'threads.net',
  ])
    assert(includesSite(host, sites));
  for (const host of [
    'github.com',
    'linkedin.com',
    'docs.example.com',
    'notx.com',
    'twitter.com.example.org',
  ])
    assert(!includesSite(host, sites));
  const ids = appIDs(defaultBans());
  for (const app of [
    'com.apple.Safari',
    'org.mozilla.firefox',
    'com.microsoft.edgemac',
    'com.brave.Browser',
    'web:YouTube',
  ])
    assert(ids.includes(app));
  for (const app of ['com.google.Chrome', 'com.apple.finder', 'com.microsoft.VSCode'])
    assert(!ids.includes(app));
});
test('custom links are normalized, duplicates removed and bad hosts refused', () => {
  assert.equal(normalizeSite('HTTPS://www.Example.com/post/1?tag=a'), 'example.com');
  assert.equal(normalizeSite('*.Example.COM.'), 'example.com');
  assert.deepEqual(validateBans({ sites: ['twitter.com', 'x.com'], apps: [] }).sites, ['x.com']);
  for (const site of [
    '*',
    'com',
    'https://bad@example.org',
    'file:///etc/',
    'sometimes.*',
    'javascript:alert(1)',
  ])
    assert.throws(() => normalizeSite(site));
  for (const id of [
    'com.google.Chrome',
    'com.apple.finder',
    'com.apple.systempreferences',
    'com.prakharktyr.focus.guard',
  ])
    assert.throws(() => validateBans({ sites: [], apps: [{ name: 'App', id }] }));
});
test('migration preserves existing tasks and locking prevents list changes', () => {
  const old = initial();
  delete old.bans;
  const upgraded = update(old, { type: 'read' }, 1000);
  assert.deepEqual(upgraded.tasks, old.tasks);
  assert.deepEqual(upgraded.bans, defaultBans());
  const action = { type: 'bans', bans: { sites: ['example.org'], apps: [] } };
  const selected = update(upgraded, action, 2000);
  const active = update(selected, { type: 'start', minutes: 10 }, 3000);
  const stopped = update(active, { type: 'stop' }, 4000);
  assert.throws(() => update(stopped, action, 5000));
  assert.deepEqual(update(stopped, action, active.until).bans, action.bans);
});

test('partial ban lists retain existing choices, empty categories and active locks', () => {
  const saved = update(initial(), { type: 'start', minutes: 25 }, 1_000);
  const defaults = defaultBans();
  for (const [bans, expected] of [
    [null, defaults],
    [{ sites: ['example.org'] }, { sites: ['example.org'], apps: defaults.apps }],
    [{ apps: [] }, { sites: defaults.sites, apps: [] }],
    [
      { sites: [], apps: [] },
      { sites: [], apps: [] },
    ],
  ]) {
    const next = update({ ...saved, bans }, { type: 'read' }, 2_000);
    assert.deepEqual(next, { ...saved, bans: expected });
    assert.deepEqual(update(next, { type: 'read' }, 3_000), next);
  }
});
