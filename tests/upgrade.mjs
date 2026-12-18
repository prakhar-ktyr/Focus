import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { initial } from '../dist/extension/policy.js';

const directory = await mkdtemp(join(tmpdir(), 'focus-upgrade-'));
const path = join(directory, 'extension');
const base = 'chrome-extension://ofcanglkccdnofcfpjdflfjoheikglec/index.html';
const build = resolve('dist/extension');
const errors = [];
let browser;
try {
  // Give the old worker its original response shape without requiring a Git checkout.
  await cp(build, path, { recursive: true });
  const manifest = JSON.parse(await readFile(join(build, 'manifest.json'), 'utf8'));
  await writeFile(join(path, 'manifest.json'), JSON.stringify({ ...manifest, version: '0.1.0' }));
  await writeFile(
    join(path, 'worker.js'),
    `
    chrome.runtime.onMessage.addListener((action, sender, reply) => {
      chrome.storage.local.get("state").then(reply);
      return true;
    });`,
  );
  browser = await chromium.launchPersistentContext(join(directory, 'profile'), {
    channel: 'chromium',
    headless: true,
    args: [
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-extensions-except=' + path,
      '--load-extension=' + path,
    ],
  });
  browser.setDefaultTimeout(8000);
  browser.on('weberror', (event) => errors.push(event.error().message));
  const manager = await browser.newPage();
  await manager.goto('chrome://extensions/');
  // Unpacked extension reloads require Developer mode in the disposable profile.
  const toggle = manager
    .getByRole('button', { name: 'Developer mode' })
    .or(manager.getByRole('switch', { name: 'Developer mode' }));
  if (!(await manager.getByRole('button', { name: 'Load unpacked' }).isVisible())) await toggle.click();
  await manager.getByRole('button', { name: 'Load unpacked' }).waitFor();
  const worker = browser.serviceWorkers()[0] ?? (await browser.waitForEvent('serviceworker'));
  // Older versions had no ban list or session length, and kept the selected task first.
  const legacy = initial();
  delete legacy.bans;
  delete legacy.current;
  delete legacy.minutes;
  delete legacy.history;
  legacy.tasks.reverse();
  legacy.tasks[0].note = 'Saved before upgrade';
  // Before Focus 0.5, the schedule was one set of hours for weekdays and one for weekends.
  legacy.schedule = {
    weekdays: { enabled: true, start: '10:00', end: '10:30' },
    weekends: { enabled: false, start: '06:00', end: '16:00' },
  };
  legacy.completed = 4;
  legacy.until = Date.now() + 3600_000;
  await worker.evaluate((state) => chrome.storage.local.set({ state }), legacy);

  // Updating files alone leaves the running worker unchanged.
  await cp(build, path, { recursive: true });
  const page = await browser.newPage();
  await page.goto(base);
  await page.locator('#reloadFocus').waitFor();
  assert.equal(await page.locator('#bans').isVisible(), false);
  assert.equal(await page.locator('main').isVisible(), false);
  assert.equal(await page.evaluate(() => chrome.runtime.getManifest().version), '0.1.0');
  const opened = browser.waitForEvent('page');
  await page.click('#reloadFocus');
  const current = await opened;
  await current.waitForURL(base);
  await current.locator('body.locked').waitFor();
  await current.locator('#coverage').filter({ hasText: /sites/ }).waitFor();
  const { state } = await current.evaluate(() => chrome.storage.local.get('state'));
  assert.deepEqual(state, {
    ...legacy,
    bans: initial().bans,
    current: 'story',
    minutes: 10,
    history: [],
    schedule: [
      { days: [1, 2, 3, 4, 5], dates: [], start: '10:00', end: '10:30', on: true },
      { days: [0, 6], dates: [], start: '06:00', end: '16:00', on: false },
    ],
  });
  assert.equal(await current.locator('#title').innerText(), 'Rehearse a project story');
  await current.click('#bans');
  await current.click('#showApps');
  assert(await current.getByRole('checkbox', { name: 'Safari' }).isChecked());
  assert.deepEqual(errors, []);
  console.log('Recovered from an old worker and preserved the tasks, schedule, progress and lock.');
} finally {
  await browser?.close();
  await rm(directory, { recursive: true, force: true });
}
