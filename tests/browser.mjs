import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, cp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const profile = await mkdtemp(join(tmpdir(), 'focus-browser-'));
// Pre-grant one test origin in the temporary build so CI needs no permission dialog.
const path = join(profile, 'test-extension');
await cp(resolve('dist/extension'), path, { recursive: true });
const manifest = JSON.parse(await readFile(join(path, 'manifest.json'), 'utf8'));
manifest.host_permissions.push('*://*.custom.example.org/*');
await writeFile(join(path, 'manifest.json'), JSON.stringify(manifest));
const base = 'chrome-extension://ofcanglkccdnofcfpjdflfjoheikglec/index.html';
const errors = [];
let browser;
async function launch() {
  browser = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1250, height: 810 },
    args: [
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-extensions-except=' + path,
      '--load-extension=' + path,
    ],
  });
  browser.setDefaultTimeout(5000);
  browser.on('weberror', (error) => errors.push(error.error().message));
  // No live account or requests to any site. DNR runs before these responses.
  await browser.route(/^https?:/, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html><body><div id="feed">Fixture</div><div id="related">Related videos</div><video controls></video></body></html>',
    }),
  );
  const page = await browser.newPage();
  await page.goto(base);
  await page.locator('#start').waitFor();
  return page;
}
async function tab(url) {
  const page = await browser.newPage();
  await page.goto(url);
  return page;
}
async function blocked(url) {
  const page = await tab(url);
  await page.waitForURL(base + '#blocked');
  await page.locator('body.locked').waitFor();
  if (url === 'https://x.com/home') {
    assert.equal(await page.locator('#start').innerText(), 'Return to task →');
    await page.click('#start');
    assert.equal(await page.locator('#count').innerText(), '3');
  }
  await page.close();
}
try {
  const page = await launch();
  const custom = await tab('https://news.custom.example.org/');
  await custom.locator('#feed').waitFor();
  await page.bringToFront();
  if (process.env.FOCUS_SCREENSHOT) await page.screenshot({ path: 'docs/study.png' });
  await page.click('#bans');
  if (process.env.FOCUS_SCREENSHOT) await page.locator('#banList').screenshot({ path: 'docs/sites.png' });
  await page.fill('#domain', 'https://www.custom.example.org/something');
  await page.locator('#addSite button').click();
  await page.getByRole('checkbox', { name: 'custom.example.org' }).waitFor();
  await page.getByRole('checkbox', { name: /Facebook/ }).click();
  await page.click('#showApps');
  assert(await page.getByRole('checkbox', { name: 'Safari' }).isChecked());
  if (process.env.FOCUS_SCREENSHOT) await page.locator('#banList').screenshot({ path: 'docs/apps.png' });
  await page.click('#saveBans');
  await page.locator('#banList').waitFor({ state: 'hidden' });
  const reddit = await tab('https://old.reddit.com/');
  await reddit.locator('#feed').waitFor();
  await page.bringToFront();

  await page.click('#start');
  await page.locator('body.locked').waitFor();
  await reddit.locator('#feed').waitFor({ state: 'hidden' });
  await custom.locator('#feed').waitFor({ state: 'hidden' });
  await blocked('https://custom.example.org/');
  console.log('Custom website blocked, including an existing subdomain tab');
  await page.click('#bans');
  assert.equal(await page.locator('#saveBans').isVisible(), false);
  assert.equal(await page.getByRole('checkbox', { name: /Instagram/ }).isDisabled(), true);
  await page.keyboard.press('Escape');
  const unlisted = await tab('https://www.facebook.com/');
  await unlisted.locator('#feed').waitFor();
  console.log('Existing tab covered, unlisted site accessible, active lists locked');
  for (const url of [
    'https://x.com/home',
    'https://instagram.com/',
    'https://mobile.tiktok.com/',
    'https://twitter.com/',
    'https://www.reddit.com/',
    'https://youtube.com/',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
  ])
    await blocked(url);
  const other = await tab('https://example.org/');
  await other.locator('#feed').waitFor();
  console.log('Blocked direct navigation and preserved unrelated sites');
  await page.click('#video');
  await page.fill('#link', 'https://youtu.be/dQw4w9WgXcQ?list=abc');
  const opened = browser.waitForEvent('page');
  await page.click('#saveLink');
  const tutorial = await opened;
  // A chrome.tabs.create navigation can precede Playwright interception.
  // DNS is disabled. Repeat the canonical request against the fixture.
  await tutorial
    .waitForURL('https://www.youtube.com/watch?v=dQw4w9WgXcQ', { waitUntil: 'commit' })
    .catch(() => {});
  assert.equal(
    await browser
      .serviceWorkers()[0]
      .evaluate(async () => (await chrome.storage.session.get('tutorialTab')).tutorialTab.url),
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  );
  await tutorial.goto('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await tutorial.locator('video').waitFor();
  assert.equal(tutorial.url(), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await tutorial.locator('#related').waitFor({ state: 'hidden' });
  await tutorial.evaluate(() => history.pushState({}, '', '/shorts/dQw4w9WgXcQ'));
  await tutorial.locator('video').waitFor({ state: 'hidden' });
  await tutorial.evaluate(() => history.back());
  await tutorial.locator('video').waitFor();
  await page.click('#break');
  await tutorial.locator('video').waitFor({ state: 'hidden' });
  await blocked('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await page.click('#start');
  await tutorial.locator('video').waitFor();
  await page.click('#stop');
  await blocked('https://m.reddit.com/');
  console.log('Exact video, SPA navigation, break, resume and early stop passed');
  await browser.close();
  const restarted = await launch();
  await blocked('https://x.com/');
  console.log('Restart preserved active protection');
  const worker = browser.serviceWorkers()[0];
  await worker.evaluate(async () => {
    const { state } = await chrome.storage.local.get('state');
    state.until = Date.now() - 1;
    await chrome.storage.local.set({ state });
  });
  await restarted.reload();
  await restarted.locator('#start').waitFor();
  const free = await tab('https://www.reddit.com/');
  await free.locator('#feed').waitFor();
  console.log('Expiry released the feed');
  await restarted.click('#queue');
  await restarted.fill('input[name=title]', 'Read about queues');
  await restarted.fill('input[name=note]', 'Sketch a queue');
  await restarted.locator('#add button').click();
  await restarted.getByText('Read about queues').click();
  await restarted.click('#edit');
  await restarted.fill('#next', 'Implement enqueue');
  await restarted.locator('#update .primary').click();
  await restarted.reload();
  await restarted.getByText('Implement enqueue').waitFor();
  await restarted.click('#hours');
  await restarted.check('#weekdays');
  await restarted.check('#weekends');
  for (const key of ['weekdays', 'weekends']) {
    await restarted.fill('#' + key + 'Start', '00:00');
    await restarted.fill('#' + key + 'End', '23:59');
  }
  await restarted.locator('#schedule .primary').click();
  const minute = await restarted.evaluate(() => {
    const n = new Date();
    return n.getHours() * 60 + n.getMinutes();
  });
  if (minute < 1439) {
    await restarted.locator('body.locked').waitFor();
    await free.locator('#feed').waitFor({ state: 'hidden' });
    await restarted.click('#hours');
    await restarted.uncheck('#weekdays');
    await restarted.uncheck('#weekends');
    await restarted.locator('#schedule .primary').click();
    await blocked('https://reddit.com/');
    console.log('Queue, notes, automatic protection and schedule changes passed');
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await rm(profile, { recursive: true, force: true });
}
