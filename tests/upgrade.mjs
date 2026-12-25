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
const lesson = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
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
    chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_AND_UNTRUSTED_CONTEXTS' });
    chrome.runtime.onMessage.addListener((action, sender, reply) => {
      chrome.storage.local.get("state").then(({ state }) =>
        reply(action.type === 'guard' ? { sites: ['youtube.com'], until: state.until, lesson: '' } : { state }),
      );
      return true;
    });`,
  );
  // Old page guards also went on after a reload, unlike these.
  const guard = await readFile(join(build, 'guard.js'), 'utf8');
  const oldGuard = guard.replace(/if \(replaced\(\)\)\s+return;\s+(const now|render)/g, '$1');
  assert.equal(guard.split('replaced()').length - oldGuard.split('replaced()').length, 2);
  await writeFile(join(path, 'guard.js'), oldGuard);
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
  // Stand-ins for YouTube and for YouTube Studio, which has a player in a frame.
  await browser.route(/^https?:/, (route) => {
    const studio = new URL(route.request().url()).hostname === 'studio.youtube.com';
    const player = studio ? '<iframe src="https://www.youtube.com/embed/x"></iframe>' : '';
    const body = '<!doctype html><p id="page">Page</p><video></video>' + player;
    return route.fulfill({ contentType: 'text/html', body });
  });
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
  // A YouTube tab that the old version covered.
  const watching = await browser.newPage();
  await watching.goto(lesson);
  const shown = watching.locator('#page');
  await shown.waitFor({ state: 'hidden' });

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
  await current.keyboard.press('Escape');
  console.log('Recovered from an old worker and preserved the tasks, schedule, progress and lock.');

  // A video plays on in a tab from before the reload. A guard that is left there would pause it.
  const plays = (tab) =>
    tab.evaluate(async () => {
      const video = document.querySelector('video');
      video.play().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 200));
      return !video.paused;
    });
  await shown.waitFor({ state: 'hidden' });
  await current.click('#start');
  await current.click('#video');
  await current.fill('#link', lesson);
  await current.click('#saveLink');
  await shown.waitFor();
  assert(await plays(watching), 'a guard from before the upgrade paused the lesson');

  // The same goes for a reload of this version, also for a player in a frame.
  await current.bringToFront();
  await current.click('#edit');
  await current.click('#studioLink');
  await current.click('#update .primary');
  await current.locator('#notes').waitFor({ state: 'hidden' });
  const studio = await browser.newPage();
  await studio.goto('https://studio.youtube.com/');
  const parts = [studio.locator('#page'), studio.frameLocator('iframe').locator('#page')];
  for (const part of parts) await part.waitFor();
  await current.bringToFront();
  await current.click('#stop');
  for (const part of parts) await part.waitFor({ state: 'hidden' });
  const reopened = browser.waitForEvent('page');
  await current
    .evaluate(async () => {
      await chrome.storage.local.set({ reopenAfterUpdate: Date.now() + 60_000 });
      chrome.runtime.reload();
    })
    .catch(() => {});
  const reloaded = await reopened;
  await reloaded.waitForURL(base);
  await reloaded.click('#start');
  for (const part of parts) await part.waitFor();
  assert(await plays(studio), 'a guard from before the reload paused a video');
  assert.deepEqual(errors, []);
  console.log('Tabs that were open while Focus reloaded were covered and shown again.');
} finally {
  await browser?.close();
  await rm(directory, { recursive: true, force: true });
}
