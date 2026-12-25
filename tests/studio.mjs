import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

// YouTube Studio opens only for a task that links to it, while its timer runs. These pages stand
// in for Studio and YouTube, as nobody is signed in here.
const profile = await mkdtemp(join(tmpdir(), 'focus-studio-'));
const path = resolve('dist/extension');
const base = 'chrome-extension://ofcanglkccdnofcfpjdflfjoheikglec/index.html';
const studioURL = 'https://studio.youtube.com/';
const uploading = studioURL + 'channel/UC1/videos/upload';
const signIn = 'https://www.youtube.com/signin?next=https%3A%2F%2Fstudio.youtube.com%2F';
const pages = {
  // A frame of its own, the preview of a video, and a link that leaves for YouTube.
  studio: `
    <h1 id="dashboard">Channel dashboard</h1>
    <div id="comments">Comments on your videos</div>
    <a id="view" target="_blank" href="https://www.youtube.com/shorts/dQw4w9WgXcQ">View on YouTube</a>
    <iframe id="own" src="https://studio.youtube.com/identity"></iframe>
    <iframe id="preview" src="https://www.youtube.com/embed/dQw4w9WgXcQ"></iframe>`,
  player: '<video controls></video><div class="ytp-pause-overlay">More videos</div>',
  article: '<p id="page">Article</p><iframe id="preview" src="https://www.youtube.com/embed/x"></iframe>',
  other: '<p id="page">Page</p>',
};
const errors = [];
let browser;
try {
  browser = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    args: [
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-extensions-except=' + path,
      '--load-extension=' + path,
    ],
  });
  browser.setDefaultTimeout(5000);
  browser.on('weberror', (error) => errors.push(error.error().message));
  await browser.route(/^https?:/, (route) => {
    const { hostname, pathname } = new URL(route.request().url());
    const page = pathname.startsWith('/embed/')
      ? 'player'
      : hostname === 'studio.youtube.com' && pathname !== '/identity'
        ? 'studio'
        : pathname === '/article'
          ? 'article'
          : 'other';
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body>' + pages[page] });
  });
  const tab = async (url) => {
    const page = await browser.newPage();
    await page.goto(url);
    return page;
  };
  const page = await tab(base);
  await page.locator('#start').waitFor();
  const worker = browser.serviceWorkers()[0];
  // Protection from a block that outlasts every timer below.
  const change = async (fields) => {
    await worker.evaluate(async (fields) => {
      const { state } = await chrome.storage.local.get('state');
      if (fields.session) fields.session = { ...state.session, ...fields.session };
      await chrome.storage.local.set({ state: { ...state, ...fields } });
    }, fields);
    await page.reload();
    await page.locator('#start').waitFor();
  };
  await change({ until: Date.now() + 3 * 3600000 });
  const task = (name) => page.locator('#list').getByRole('button', { name: new RegExp('^' + name) });
  const choose = async (name) => {
    await task(name).click();
    await page.locator('#title').filter({ hasText: name }).waitFor();
  };
  const opens = async (url) => {
    const page = await tab(url);
    await page.locator('#page').waitFor();
    await page.close();
  };
  const blocked = async (url, notice = /That site is on your ban list/, hash = '#blocked') => {
    const page = await tab(url);
    await page.waitForURL(base + hash);
    assert.match(await page.locator('#blockedText').innerText(), notice);
    await page.close();
  };
  const noStudio = (help) => blocked(studioURL, help, '#studio');

  // Without such a task Studio stays blocked, and its notice says how to open it.
  await noStudio(
    /^YouTube Studio opens while the timer runs on a task that links to it\. Put studio\.youtube/,
  );
  await blocked(signIn);
  // Unlike a lesson, the link can be added while protection is on.
  await page.fill('#newTasks', 'Upload my first Short studio.youtube.com');
  await page.locator('#newTasks').press('Enter');
  await task('Upload my first Short').waitFor();
  await noStudio(/on a task that links to it, such as “Upload my first Short”\.$/);
  await choose('Upload my first Short');
  assert.equal(await page.locator('#note').innerText(), 'YouTube Studio opens while the timer runs.');
  await noStudio(/^YouTube Studio opens while this task’s timer runs\.$/);
  const opened = browser.waitForEvent('page');
  await page.click('#start');
  const studio = await opened;
  // This navigation can precede Playwright's interception, so repeat it against the stand-in.
  await studio.waitForURL(studioURL, { waitUntil: 'commit' }).catch(() => {});
  await studio.goto(uploading);
  console.log('YouTube Studio stayed blocked until the timer ran on a task that links to it');

  // Studio shows as it is, with its frames. A player in it suggests no other videos.
  for (const part of ['#dashboard', '#comments']) await studio.locator(part).waitFor();
  await studio.frameLocator('#own').locator('#page').waitFor();
  const preview = studio.frameLocator('#preview');
  await preview.locator('video').waitFor();
  assert(await preview.locator('.ytp-pause-overlay').isHidden(), 'a player in Studio suggests videos');
  await opens(signIn);
  // The rest of YouTube stays blocked, also where Studio links to it.
  for (const url of [
    'https://www.youtube.com/',
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
    'https://music.youtube.com/',
  ])
    await blocked(url);
  const left = browser.waitForEvent('page');
  await studio.click('#view');
  const view = await left;
  await view.waitForURL(base + '#blocked');
  await view.close();
  const article = await tab('https://example.org/article');
  await article.locator('#page').waitFor();
  assert.equal(await article.frameLocator('#preview').locator('video').count(), 0);
  await article.close();
  console.log('Studio, its players and signing in worked, and the rest of YouTube stayed blocked');

  // Focus covers Studio rather than closing it, so an upload carries on.
  const covered = () => studio.locator('#dashboard').waitFor({ state: 'hidden' });
  const returns = async (url, action) => {
    let another = 0;
    const count = () => another++;
    browser.on('page', count);
    await action();
    await studio.waitForURL(url);
    await studio.locator('#dashboard').waitFor();
    await page.waitForTimeout(300);
    browser.off('page', count);
    assert.equal(another, 0, 'Focus opened another tab');
  };
  await studio.evaluate(() => (window.upload = 'running'));
  await page.click('#break');
  await covered();
  // The cover says so in a closed shadow root, which only the debugger can read.
  const debug = await browser.newCDPSession(studio);
  const { nodes } = await debug.send('Accessibility.getFullAXTree');
  const said = nodes.map((node) => node.name?.value ?? '').join(' ');
  assert.match(
    said,
    /YouTube Studio opens while the timer runs on a task .* Uploads in progress keep going\./,
  );
  await noStudio(/^YouTube Studio opens while this task’s timer runs\.$/);
  await returns(uploading, () => page.click('#start'));
  await choose('Two Sum');
  await covered();
  await choose('Upload my first Short');
  await returns(uploading, () => page.click('#start'));
  const runOut = async () => {
    await change({ session: { started: Date.now() - 602000, ends: Date.now() - 2000 } });
    await page.locator('#start').filter({ hasText: 'Start 10 min →' }).waitFor();
    await covered();
  };
  await runOut();
  // Focus finds an open Studio tab even after it forgets which one it opened.
  await worker.evaluate(() => chrome.storage.session.remove('resourceTab'));
  await returns(uploading, () => page.click('#start'));
  assert.equal(await studio.evaluate(() => window.upload), 'running');
  // A reload while Studio is covered leaves its notice in the tab. Start there opens Studio again.
  await runOut();
  await studio.reload().catch(() => {});
  await studio.waitForURL(base + '#studio');
  await returns(studioURL, () => studio.click('#start'));
  // Outside protection the tab can move on to YouTube. Start takes it back to Studio.
  await change({ until: 0, session: undefined });
  await studio.goto('https://www.youtube.com/feed/you');
  await studio.locator('#page').waitFor();
  await returns(studioURL, () => page.click('#start'));
  console.log('A break, another task and the end of the timer covered Studio and kept its page');

  // One click links a task to Studio. An address typed without https:// is a link too.
  const saved = async (title) =>
    (await page.evaluate(() => chrome.storage.local.get('state'))).state.tasks.find((t) => t.title === title)
      .url;
  await choose('Rehearse a project story');
  await covered();
  await page.click('#edit');
  await page.click('#studioLink');
  assert(await page.locator('#studioLink').isHidden());
  await page.click('#update .primary');
  await page.locator('#notes').waitFor({ state: 'hidden' });
  assert.equal(await saved('Rehearse a project story'), 'https://studio.youtube.com');
  await studio.locator('#dashboard').waitFor();
  await page.click('#edit');
  await page.fill('#taskLink', 'example.org/story');
  await page.locator('#taskLink').press('Enter');
  await page.locator('#notes').waitFor({ state: 'hidden' });
  assert.equal(await saved('Rehearse a project story'), 'https://example.org/story');
  await covered();
  console.log('A task gained and lost its Studio link while its timer ran');
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await rm(profile, { recursive: true, force: true });
}
