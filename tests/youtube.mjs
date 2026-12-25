import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

// With YouTube banned, a task can open YouTube Studio or all of YouTube while its timer runs. These
// pages stand in for both, as nobody is signed in here.
const profile = await mkdtemp(join(tmpdir(), 'focus-youtube-'));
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
  other: '<p id="page">Page</p><video></video>',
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
  const blocked = async (url, notice = /That site is on your ban list/, hash = '#youtube') => {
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
  await preview.locator('.ytp-pause-overlay').waitFor({ state: 'hidden' });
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
  await view.waitForURL(base + '#youtube');
  await view.close();
  const article = await tab('https://example.org/article');
  await article.locator('#page').waitFor();
  assert.equal(await article.frameLocator('#preview').locator('video').count(), 0);
  await article.close();
  console.log('Studio, its players and signing in worked, and the rest of YouTube stayed blocked');

  // Focus covers Studio rather than closing it, so an upload carries on.
  const covered = () => studio.locator('#dashboard').waitFor({ state: 'hidden' });
  // A cover keeps its text in a closed shadow root, which only the debugger can read.
  const said = async (page) => {
    const debug = await browser.newCDPSession(page);
    const { nodes } = await debug.send('Accessibility.getFullAXTree');
    await debug.detach();
    return nodes.map((node) => node.name?.value ?? '').join(' ');
  };
  const returns = async (url, action, tab = studio, part = '#dashboard') => {
    let another = 0;
    const count = () => another++;
    browser.on('page', count);
    await action();
    await tab.waitForURL(url);
    await tab.locator(part).waitFor();
    await page.waitForTimeout(300);
    browser.off('page', count);
    assert.equal(another, 0, 'Focus opened another tab');
  };
  await studio.evaluate(() => (window.upload = 'running'));
  await page.click('#break');
  await covered();
  assert.match(
    await said(studio),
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
  const stored = async (title) =>
    (await page.evaluate(() => chrome.storage.local.get('state'))).state.tasks.find((t) => t.title === title);
  const saved = async (title) => (await stored(title)).url;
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

  // A task can open all of YouTube too. That can be turned on during protection.
  const story = 'Rehearse a project story';
  const channel = 'https://www.youtube.com/@some-channel';
  const all = page.locator('#youTube');
  const save = async () => {
    await page.click('#update .primary');
    await page.locator('#notes').waitFor({ state: 'hidden' });
  };
  await page.click('#stop');
  await page.click('#edit');
  await all.check();
  await page.fill('#taskLink', channel);
  await save();
  await task(story).getByText('Opens YouTube').waitFor();
  const waits = /^YouTube opens while this task’s timer runs\.$/;
  await noStudio(waits);
  assert.match(await page.locator('#promise').innerText(), /Starting opens YouTube while the timer runs\.$/);
  // Start works from the notice too, which then goes.
  const notice = await tab('https://www.youtube.com/');
  await notice.waitForURL(base + '#youtube');
  assert.match(await notice.locator('#blockedText').innerText(), waits);
  const channelOpened = browser.waitForEvent('page');
  await notice.click('#start');
  const site = await channelOpened;
  await notice.locator('#blockedNotice').waitFor({ state: 'hidden' });
  await notice.close();
  await site.waitForURL(channel, { waitUntil: 'commit' }).catch(() => {});
  await site.goto(channel);
  // Nothing on YouTube is blocked or hidden, in its own tabs or in players on other sites.
  for (const url of [
    channel,
    'https://www.youtube.com/',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://music.youtube.com/',
  ])
    await opens(url);
  await studio.locator('#dashboard').waitFor();
  const post = await tab('https://example.org/article');
  const embedded = post.frameLocator('#preview').locator('.ytp-pause-overlay');
  await embedded.waitFor();
  await blocked('https://x.com/', undefined, '#blocked');
  console.log('A task opened all of YouTube, chosen during protection, and nothing else on the ban list');

  // A break covers every YouTube page. Starting again shows them as they were, without another tab.
  const watching = 'https://www.youtube.com/watch?v=EerdGm-ehJQ';
  const shown = site.locator('#page');
  const closes = () => shown.waitFor({ state: 'hidden' });
  await site.goto(watching);
  await page.bringToFront();
  await page.click('#break');
  await closes();
  await covered();
  await embedded.waitFor({ state: 'hidden' });
  assert.match(await said(site), /YouTube opens while this task’s timer runs\. Return to Focus/);
  assert.match(await said(studio), /this task’s timer runs\. Uploads in progress keep going\./);
  await returns(watching, () => page.click('#start'), site, '#page');
  await choose('Two Sum');
  await closes();
  await choose(story);
  await shown.waitFor();
  // The page covers itself when the timer ends, without waiting for Chrome to wake Focus.
  await change({ session: { ends: Date.now() + 2000 } });
  await shown.waitFor();
  await closes();
  await page.locator('#start').filter({ hasText: 'Start 10 min →' }).waitFor();
  // A tutorial for this task has no limits. Turning the choice off closes YouTube at once.
  await returns(watching, () => page.click('#start'), site, '#page');
  await page.click('#video');
  await page.fill('#link', 'https://youtu.be/dQw4w9WgXcQ');
  assert.equal(await page.locator('#saveLink').innerText(), 'Save lesson');
  await page.click('#saveLink');
  await page.locator('#videos').waitFor({ state: 'hidden' });
  assert.equal((await stored(story)).video, 'dQw4w9WgXcQ');
  await page.click('#edit');
  await all.uncheck();
  await page.fill('#taskLink', '');
  await save();
  await closes();
  assert.equal((await stored(story)).youTube, undefined);
  console.log('A break, another task, the end of the timer and turning the choice off covered YouTube again');

  // Turning it on again shows YouTube at once, as the timer still runs.
  await page.click('#edit');
  await all.check();
  await save();
  await shown.waitFor();
  // Without YouTube on the ban list there is nothing to choose, and an edit keeps the choice.
  await change({ until: 0, session: undefined, bans: { sites: ['x.com'], apps: [] } });
  await page.click('#edit');
  assert(await page.locator('#youTubeOption').isHidden());
  await page.fill('#next', 'Compare five');
  await save();
  const { note, youTube } = await stored(story);
  assert.deepEqual([note, youTube], ['Compare five', true]);
  console.log('The choice opened YouTube while the timer ran, and stayed when YouTube left the ban list');
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await rm(profile, { recursive: true, force: true });
}
