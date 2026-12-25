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
const html = (body) => '<!doctype html><html><body>' + body + '</body></html>';
const fixture = '<div id="feed">Fixture</div><div id="related">Related videos</div><video controls></video>';
// The parts of a YouTube watch page that a lesson keeps or hides.
const watch = `
  <ytd-masthead>Search YouTube</ytd-masthead>
  <ytd-watch-flexy><div id="columns">
    <div id="primary">
      <div id="player">
        <video controls></video>
        <div class="ytp-heat-map-container">Most replayed</div>
        <div class="ytp-ce-element">Another video</div>
      </div>
      <div id="below">
        <ytd-watch-metadata><div id="above-the-fold">
          <div id="title"><h1>Lesson title</h1></div>
          <div id="top-row"><div id="owner">Channel</div><div id="actions">Like</div></div>
          <div id="bottom-row"><div id="description">
            <a id="notes" target="_blank"
              href="/redirect?event=video_description&q=https%3A%2F%2Fexample.org%2Fnotes">Notes</a>
            <ytd-structured-description-content-renderer><div id="items">
              <ytd-expandable-video-description-body-renderer>Description</ytd-expandable-video-description-body-renderer>
              <ytd-video-description-infocards-section-renderer>More videos</ytd-video-description-infocards-section-renderer>
            </div></ytd-structured-description-content-renderer>
          </div></div>
        </div></ytd-watch-metadata>
        <div id="merch-shelf">Merch</div>
        <ytd-comments id="comments">Comments</ytd-comments>
      </div>
    </div>
    <div id="secondary"><div id="related">Related videos</div></div>
  </div></ytd-watch-flexy>`;
const leaving = (to) =>
  '<ytd-masthead>Search YouTube</ytd-masthead><p id="leave">Leave YouTube?</p><a id="go" href="' +
  to +
  '">Go to site</a>';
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
  await browser.route(/^https?:/, (route) => {
    const url = new URL(route.request().url());
    if (url.origin + url.pathname === 'https://www.youtube.com/redirect') {
      // YouTube forwards a description link at once, or asks first without a valid token.
      // Playwright routes only the first address of a redirect, so a page that loads
      // after one fails to resolve. One that Focus blocks never gets that far.
      const to = url.searchParams.get('q');
      if (url.searchParams.has('redir_token'))
        return route.fulfill({ status: 302, headers: { location: to } });
      return route.fulfill({ contentType: 'text/html', body: html(leaving(to)) });
    }
    const watching = url.origin + url.pathname === 'https://www.youtube.com/watch';
    return route.fulfill({ contentType: 'text/html', body: html(watching ? watch : fixture) });
  });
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
async function blocked(url, hash = /youtube/.test(url) ? '#youtube' : '#blocked') {
  const page = await tab(url);
  await page.waitForURL(base + hash);
  await page.locator('body.locked').waitFor();
  assert.match(
    await page.locator('#blockedNotice').innerText(),
    /on your ban list\. It stays blocked until /,
  );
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
  if (process.env.FOCUS_SCREENSHOT) await page.screenshot({ path: 'docs/study.png', fullPage: true });
  await page.click('#bans');
  if (process.env.FOCUS_SCREENSHOT) await page.locator('#banList').screenshot({ path: 'docs/sites.png' });
  await page.fill('#domain', 'localhost');
  await page.locator('#addSite button').click();
  await page.locator('#error').filter({ hasText: 'not an IP address or local name' }).waitFor();
  await page.fill('#domain', 'https://www.custom.example.org/something');
  await page.locator('#addSite button').click();
  await page.getByRole('checkbox', { name: 'custom.example.org' }).waitFor();
  assert(await page.locator('#error').isHidden());
  await page.getByRole('checkbox', { name: /Facebook/ }).click();
  // An unticked site of your own stays listed while the ban list is open.
  await page.getByRole('checkbox', { name: 'custom.example.org' }).uncheck();
  await page.click('#showApps');
  assert(await page.getByRole('checkbox', { name: 'Safari' }).isChecked());
  await page.click('#showSites');
  await page.getByRole('checkbox', { name: 'custom.example.org' }).check();
  await page.click('#showApps');
  if (process.env.FOCUS_SCREENSHOT) await page.locator('#banList').screenshot({ path: 'docs/apps.png' });
  await page.click('#saveBans');
  await page.locator('#banList').waitFor({ state: 'hidden' });
  // App bans need the Mac app, which this profile hasn't connected.
  assert.match(await page.locator('#coverage').innerText(), /Mac app not connected/);
  const reddit = await tab('https://old.reddit.com/');
  await reddit.locator('#feed').waitFor();
  await page.bringToFront();

  await page.click('#custom');
  await page.fill('#customHours', '0');
  await page.fill('#customMinutes', '3');
  assert(await page.locator('#start').isDisabled());
  assert.equal(await page.locator('#clock').innerText(), '--:--');
  assert.match(await page.locator('#promise').innerText(), /from 5 minutes to 8 hours/);
  await page.fill('#customHours', '9');
  assert(await page.locator('#start').isDisabled());
  await page.fill('#customHours', '3');
  await page.fill('#customMinutes', '30');
  assert.equal(await page.locator('#start').innerText(), 'Start 3 hr 30 min →');
  assert.equal(await page.locator('#clock').innerText(), '3:30:00');
  const before = Date.now();
  await page.click('#start');
  await page.locator('body.locked').waitFor();
  const { state: long } = await page.evaluate(() => chrome.storage.local.get('state'));
  assert.equal(long.minutes, 210);
  assert(long.until >= before + 210 * 60000 && long.until <= Date.now() + 210 * 60000);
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
  // Signing in to Google, even for Gmail, passes through an address of YouTube's that has no videos.
  const signIn = await tab('https://accounts.youtube.com/accounts/SetSID');
  await signIn.locator('#feed').waitFor();
  await signIn.close();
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
  // A lesson keeps its title, description and the player's Most replayed graph.
  for (const kept of [
    '#title',
    '#description',
    'ytd-expandable-video-description-body-renderer',
    '.ytp-heat-map-container',
  ])
    assert(await tutorial.locator(kept).isVisible(), kept + ' is hidden');
  for (const gone of [
    'ytd-masthead',
    '#top-row',
    'ytd-video-description-infocards-section-renderer',
    '#merch-shelf',
    '#comments',
    '.ytp-ce-element',
  ])
    assert(await tutorial.locator(gone).isHidden(), gone + ' is shown');
  // Its links open through YouTube's redirect page, which can ask first. The ban list
  // still applies where they lead.
  const linked = browser.waitForEvent('page');
  await tutorial.click('#notes');
  const leave = await linked;
  await leave.waitForLoadState();
  assert.match(leave.url(), /^https:\/\/www\.youtube\.com\/redirect\?/);
  // Hidden only once the lesson's page rules apply, as a cover would hide the question too.
  await leave.locator('ytd-masthead').waitFor({ state: 'hidden' });
  assert(await leave.locator('#leave').isVisible(), 'the redirect page is covered');
  await leave.click('#go');
  await leave.waitForURL('https://example.org/notes');
  await leave.locator('#feed').waitFor();
  await leave.close();
  await blocked(
    'https://www.youtube.com/redirect?event=video_description&redir_token=t&q=https%3A%2F%2Fx.com%2F',
    '#blocked',
  );
  console.log('A lesson shows its title and description, and their links open');
  await tutorial.evaluate(() => history.pushState({}, '', '/shorts/dQw4w9WgXcQ'));
  await tutorial.locator('video').waitFor({ state: 'hidden' });
  await tutorial.evaluate(() => history.back());
  await tutorial.locator('video').waitFor();
  await page.click('#break');
  await tutorial.locator('video').waitFor({ state: 'hidden' });
  // A break keeps the remaining time for later. The ban list stays on.
  assert.equal(await page.locator('#clockLabel').innerText(), 'On a break');
  assert.match(
    await page.locator('#promise').innerText(),
    /stays active until .+\. (Resume anytime to finish|Resuming finishes) the last 3 hr/,
  );
  assert.equal(await page.locator('#start').innerText(), 'Resume →');
  // Take a break disappears, so keyboard focus moves to Resume.
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'start');
  await blocked('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await blocked(
    'https://www.youtube.com/redirect?event=video_description&redir_token=t&q=https%3A%2F%2Fexample.org%2F',
  );
  await page.click('#start');
  await tutorial.locator('video').waitFor();
  // Switching tasks keeps the timer running and moves the video permission with the task.
  const task = (name) => page.locator('#list').getByRole('button', { name: new RegExp('^' + name) });
  const { state: running } = await page.evaluate(() => chrome.storage.local.get('state'));
  await task('Rehearse a project story').click();
  await page.locator('#title').filter({ hasText: 'Rehearse a project story' }).waitFor();
  await tutorial.locator('video').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#label').innerText(), 'IN PROGRESS');
  const { state: switched } = await page.evaluate(() => chrome.storage.local.get('state'));
  // The timer is untouched. Only the study time credited to tasks moves on.
  const timer = ({ started, ends, pausedAt }) => ({ started, ends, pausedAt });
  assert.deepEqual(timer(switched.session), timer(running.session));
  assert(switched.session.counted > (running.session.counted ?? 0));
  await task('Two Sum').click();
  await tutorial.locator('video').waitFor();
  await page.click('#stop');
  await page
    .locator('#start')
    .filter({ hasText: /^Start/ })
    .waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'start');
  const studied = page.locator('#list .task', { hasText: 'Two Sum' }).locator('.spent');
  assert.match(await studied.innerText(), /min$/);
  assert.match(await page.locator('#spent').innerText(), /min studied$/);
  await blocked('https://m.reddit.com/');
  console.log('Exact video, task switching, SPA navigation, break, resume and early stop passed');
  // Finish a task mid-session. A slow double click must not finish the next one too.
  await page.click('[data-time="25"]');
  await page.click('#start');
  await page.fill('#newTasks', 'Review notes');
  await page.locator('#newTasks').press('Enter');
  await task('Review notes').waitFor();
  // A new task cannot bring a new video into a protected window.
  const lateVideo = 'More videos https://youtu.be/EerdGm-ehJQ';
  await page.fill('#newTasks', lateVideo);
  await page.locator('#newTasks').press('Enter');
  await page.locator('#error').filter({ hasText: 'after protection ends' }).waitFor();
  assert.equal(await page.inputValue('#newTasks'), lateVideo);
  await page.fill('#newTasks', '');
  await task('Rehearse a project story').click();
  await page.locator('#start').filter({ hasText: 'Mark done ✓' }).waitFor();
  const target = await page.locator('#start').boundingBox();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2);
  await page.mouse.down({ clickCount: 1 });
  await page.mouse.up({ clickCount: 1 });
  await page.locator('#complete').filter({ hasText: '1 task done' }).waitFor();
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#complete').innerText(), '1 task done');
  assert.equal(await page.locator('#title').innerText(), 'Review notes');
  assert.equal(await page.locator('#start').innerText(), 'Mark done ✓');
  assert.equal(await page.locator('#label').innerText(), 'IN PROGRESS');
  console.log('Finishing a task moved to its neighbour and kept the timer');
  await page.click('#showHistory');
  const finished = page.locator('#past li');
  assert.equal(await finished.count(), 1);
  assert.match(await finished.innerText(), /Rehearse a project story\s+(< )?\d+ min\s+Done today/);
  assert.equal(await page.locator('#finished').innerText(), '1');
  assert.match(await page.locator('#studied').innerText(), /min$/);
  await page.keyboard.press('Escape');
  await browser.close();
  const restarted = await launch();
  assert.equal(await restarted.locator('#start').innerText(), 'Mark done ✓');
  await restarted.click('#stop');
  await restarted.locator('#start').filter({ hasText: 'Start 25 min →' }).waitFor();
  // Start says whether it extends the protection that is on or only runs the timer.
  for (const [minutes, expected] of [
    [5, /^Starting extends protection to .+\. No early unlock\.$/],
    [60, /^Protection is already on until .+, so starting only runs the timer\.$/],
  ]) {
    await browser.serviceWorkers()[0].evaluate(async (left) => {
      const { state } = await chrome.storage.local.get('state');
      state.until = Date.now() + left;
      await chrome.storage.local.set({ state });
    }, minutes * 60000);
    await restarted.reload();
    await restarted.locator('#start').filter({ hasText: 'Start 25 min →' }).waitFor();
    assert.match(await restarted.locator('#promise').innerText(), expected);
  }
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
  const lessonURL = 'https://www.youtube.com/watch?v=EerdGm-ehJQ';
  await restarted.fill(
    '#newTasks',
    'Read about queues https://example.org/queues\n- Sketch a stack\n- Learn JavaScript ' + lessonURL,
  );
  assert.equal(await restarted.locator('#addTasks').innerText(), 'Add 3 tasks');
  await restarted.locator('#newTasks').press('Enter');
  await restarted.locator('#count').filter({ hasText: '6' }).waitFor();
  assert.equal(await restarted.inputValue('#newTasks'), '');
  await restarted
    .locator('#list')
    .getByRole('button', { name: /^Read about queues/ })
    .click();
  await restarted.locator('#title').filter({ hasText: 'Read about queues' }).waitFor();
  await restarted.click('#edit');
  assert.equal(await restarted.inputValue('#taskLink'), 'https://example.org/queues');
  await restarted.fill('#next', 'Implement enqueue');
  await restarted.locator('#update .primary').click();
  await restarted.reload();
  await restarted.locator('#note').filter({ hasText: 'Implement enqueue' }).waitFor();
  assert.equal(await restarted.locator('#start').innerText(), 'Start 25 min →');
  // The pasted YouTube link became that task's tutorial. Start opens it and it plays.
  await restarted
    .locator('#list')
    .getByRole('button', { name: /^Learn JavaScript/ })
    .click();
  await restarted.locator('#title').filter({ hasText: 'Learn JavaScript' }).waitFor();
  assert.equal(await restarted.locator('#videoLabel').innerText(), 'Study tutorial');
  const lessonOpened = browser.waitForEvent('page');
  await restarted.click('#start');
  const lessonPage = await lessonOpened;
  await lessonPage.waitForURL(lessonURL, { waitUntil: 'commit' }).catch(() => {});
  assert.equal(
    await browser
      .serviceWorkers()[0]
      .evaluate(async () => (await chrome.storage.session.get('tutorialTab')).tutorialTab.url),
    lessonURL,
  );
  await lessonPage.goto(lessonURL);
  await lessonPage.locator('video').waitFor();
  assert.equal(await restarted.locator('#start').innerText(), 'Return to task →');
  // Start and Return to task bring back the lesson's own tab rather than open another one.
  async function sameTab(action) {
    let opened = false;
    const another = () => (opened = true);
    browser.on('page', another);
    await action();
    await lessonPage.waitForURL(lessonURL);
    await lessonPage.locator('video').waitFor();
    await restarted.waitForTimeout(300);
    browser.off('page', another);
    assert(!opened, 'Focus opened another tab');
  }
  const runOut = async () => {
    await worker.evaluate(async () => {
      const { state } = await chrome.storage.local.get('state');
      state.until = Date.now() + 3600000;
      state.session = { ...state.session, started: Date.now() - 25 * 60000 - 2000, ends: Date.now() - 2000 };
      await chrome.storage.local.set({ state });
    });
    await restarted.reload();
    await restarted.locator('#start').filter({ hasText: 'Start 25 min →' }).waitFor();
    await lessonPage.locator('video').waitFor({ state: 'hidden' });
  };
  // Another YouTube page that Focus covers goes back to the lesson.
  await lessonPage.evaluate(() => history.pushState({}, '', '/watch?v=dQw4w9WgXcQ'));
  await lessonPage.locator('video').waitFor({ state: 'hidden' });
  await sameTab(() => restarted.click('#start'));
  // After the session runs out, Start shows the covered lesson again without reloading it.
  await lessonPage.evaluate(() => (window.kept = true));
  await runOut();
  await sameTab(() => restarted.click('#start'));
  assert.equal(await lessonPage.evaluate(() => window.kept), true);
  // A reload while the lesson is blocked leaves Focus's notice in its tab. Start there brings it back.
  await runOut();
  await lessonPage.reload().catch(() => {});
  await lessonPage.waitForURL(base + '#youtube');
  await sameTab(() => lessonPage.click('#start'));
  // Once Focus forgets its tab, as when it reloads, it finds the lesson's tab by its address.
  await worker.evaluate(() => chrome.storage.session.remove('tutorialTab'));
  await restarted.reload();
  await restarted.locator('#start').filter({ hasText: 'Return to task →' }).waitFor();
  await sameTab(() => restarted.click('#start'));
  // A lesson that ends brings back the open dashboard rather than another one.
  let dashboards = 0;
  const counted = () => dashboards++;
  browser.on('page', counted);
  await lessonPage.evaluate(() => document.querySelector('video').dispatchEvent(new Event('ended')));
  await restarted.waitForTimeout(500);
  browser.off('page', counted);
  assert.equal(dashboards, 0);
  console.log('Start and Return to task reused the lesson tab, and Focus its dashboard');
  await lessonPage.close();
  await browser.serviceWorkers()[0].evaluate(async () => {
    const { state } = await chrome.storage.local.get('state');
    state.until = Date.now() - 1;
    await chrome.storage.local.set({ state });
  });
  await restarted.reload();
  await restarted.locator('#start').filter({ hasText: 'Start 25 min →' }).waitFor();
  await free.goto('https://www.reddit.com/');
  await free.locator('#feed').waitFor();
  console.log('A pasted YouTube link became the task tutorial and opened on Start');
  // Clearing the history keeps the study time of tasks still in the list.
  await restarted.click('#showHistory');
  assert.equal(await restarted.locator('#past li').count(), 1);
  restarted.once('dialog', (prompt) => prompt.accept());
  await restarted.click('#clearHistory');
  await restarted.locator('#pastEmpty').waitFor();
  assert.equal(await restarted.locator('#finished').innerText(), '0');
  assert(await restarted.locator('#clearHistory').isDisabled());
  await restarted.keyboard.press('Escape');
  assert.equal(await restarted.locator('#complete').innerText(), '0 tasks done');
  assert.match(
    await restarted.locator('#list .task', { hasText: 'Two Sum' }).locator('.spent').innerText(),
    /min$/,
  );
  console.log('Study time and history, including clearing it, passed');
  // Protection can be set to start later, such as after half an hour of a show.
  const status = restarted.locator('#status');
  const turnOn = restarted.locator('#later');
  const plan = restarted.locator('#blockEffect');
  const pressed = restarted.locator('#delayPicker [aria-pressed="true"]');
  const stored = () => restarted.evaluate(async () => (await chrome.storage.local.get('state')).state);
  const saveBlock = async () => {
    await restarted.click('#saveBlock');
    await restarted.locator('#blockDialog').waitFor({ state: 'hidden' });
  };
  const startOf = ({ dates, start }) => new Date(dates[0] + 'T' + start).getTime();
  assert.equal(await status.innerText(), 'Protection off');
  assert.equal(await turnOn.innerText(), 'Turn on later');
  await turnOn.click();
  assert.equal(await restarted.locator('#blockHeading').innerText(), 'Turn on protection');
  assert(await restarted.locator('#removeBlock').isHidden());
  assert.deepEqual(await pressed.allInnerTexts(), ['30 min', '50 min']);
  const starting = /^It starts .+ and stays on until .+\. You can change or remove it until it starts\.$/;
  assert.match(await plan.innerText(), starting);
  // A typed delay is checked before it can be saved.
  await restarted.click('#wait [data-minutes="custom"]');
  const typed = restarted.locator('#wait input').nth(1);
  assert.equal(await typed.inputValue(), '30');
  await typed.fill('0');
  assert.equal(await plan.innerText(), 'Choose a delay from 1 minute to under 24 hours.');
  assert(await restarted.locator('#saveBlock').isDisabled());
  await typed.fill('45');
  await restarted.click('#stay [data-minutes="rest"]');
  assert.match(await plan.innerText(), starting);
  const asked45 = Date.now();
  await saveBlock();
  const planned = (await stored()).schedule;
  assert.equal(planned.length, 3);
  assert.equal(planned[2].end, '00:00');
  const extra = startOf(planned[2]) - asked45 - 45 * 60000;
  assert(extra >= 0 && extra < 3000, 'The delay is ' + extra + ' ms off');
  // The dashboard says when it starts and changes that same block. Until then nothing is blocked.
  const label = await restarted.evaluate(
    async (when) => (await import(chrome.runtime.getURL('format.js'))).untilLabel(when),
    startOf(planned[2]),
  );
  assert.equal(await status.innerText(), 'Protection off until ' + label);
  assert(await free.locator('#feed').isVisible());
  assert.equal(await turnOn.innerText(), 'Change');
  await turnOn.click();
  assert.equal(await restarted.locator('#blockHeading').innerText(), 'Edit block');
  // It keeps its start until another delay is chosen.
  assert.deepEqual(await pressed.allInnerTexts(), ['Rest of the day']);
  await restarted.click('#stay [data-minutes="90"]');
  await saveBlock();
  const changed = (await stored()).schedule;
  assert.equal(changed.length, 3);
  assert.equal(changed[2].start, planned[2].start);
  assert.notEqual(changed[2].end, planned[2].end);
  // On dates shows the time the delay comes to, here one changed but not saved.
  const chosenDates = restarted.locator('#calendar [aria-pressed="true"]');
  await turnOn.click();
  await restarted.click('#once');
  assert.equal(await chosenDates.count(), 1);
  assert.equal(await restarted.inputValue('#blockStart'), planned[2].start.slice(0, 5));
  await restarted.click('#cancelBlock');
  await turnOn.click();
  await restarted.click('#wait [data-minutes="120"]');
  await restarted.click('#once');
  assert.equal(await chosenDates.count(), 1);
  assert.notEqual(await restarted.inputValue('#blockStart'), planned[2].start.slice(0, 5));
  restarted.once('dialog', (prompt) => prompt.accept());
  await restarted.click('#removeBlock');
  await restarted.locator('#blockDialog').waitFor({ state: 'hidden' });
  assert.equal((await stored()).schedule.length, 2);
  assert.equal(await status.innerText(), 'Protection off');
  assert.equal(await turnOn.innerText(), 'Turn on later');
  // When the delay is over it turns on by itself, in a tab that was already open too.
  const due = await restarted.evaluate(async () => {
    const { delayedBlock } = await import(chrome.runtime.getURL('schedule.js'));
    const { state } = await chrome.storage.local.get('state');
    const block = delayedBlock(Date.now() + 2000, 1);
    await chrome.runtime.sendMessage({ type: 'schedule', schedule: [...state.schedule, block] });
    return block;
  });
  assert(await free.locator('#feed').isVisible());
  await free.locator('#feed').waitFor({ state: 'hidden' });
  const late = Date.now() - startOf(due);
  assert(late >= 0 && late < 1000, 'Protection started ' + late + ' ms after the delay');
  await status.filter({ hasText: /^Protected until / }).waitFor();
  assert(await turnOn.isHidden());
  await browser.serviceWorkers()[0].evaluate(async () => {
    const { state } = await chrome.storage.local.get('state');
    state.until = Date.now() - 1;
    state.schedule.pop();
    await chrome.storage.local.set({ state });
  });
  await restarted.reload();
  await free.locator('#feed').waitFor();
  console.log('Protection set for later could be changed or removed, then started on time by itself');
  // The two suggested weekly blocks start off.
  await restarted.click('#hours');
  const blocks = restarted.locator('#blocks .block');
  assert.equal(await blocks.count(), 2);
  assert.match(await blocks.first().innerText(), /Weekdays[\s\S]*Off/);
  assert.equal(await blocks.first().getByRole('switch').isChecked(), false);
  // An all-day block for today starts protection right away, and says so before saving.
  await restarted.click('#addBlock');
  await restarted.click('#once');
  assert(await restarted.locator('#saveBlock').isDisabled());
  await restarted.locator('#calendar [aria-current="date"]').click();
  await restarted.check('#allDay');
  await restarted.locator('#saveBlock').filter({ hasText: 'Save and start now' }).waitFor();
  assert.match(await restarted.locator('#blockEffect').innerText(), /starts protection now, until midnight/);
  await restarted.click('#saveBlock');
  await restarted.locator('#blockDialog').waitFor({ state: 'hidden' });
  await restarted.locator('body.locked').waitFor();
  await free.locator('#feed').waitFor({ state: 'hidden' });
  assert.match(await blocks.nth(2).innerText(), /Today\s+All day/);
  assert.match(await restarted.locator('#effect').innerText(), /Protection is on until midnight/);
  // Tomorrow and the day after: their date keys and weekday names, as the dashboard sees them.
  const ahead = await restarted.evaluate(() =>
    [1, 2].map((n) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      const key = [d.getFullYear(), d.getMonth() + 1, d.getDate()]
        .map((x) => String(x).padStart(2, '0'))
        .join('-');
      return { key, name: d.toLocaleDateString([], { weekday: 'long' }) };
    }),
  );
  const later = ', then each later day locks in when the day before it begins.';
  // Every day, all day, would lock in protection through tomorrow and then never let it end.
  await restarted.click('#addBlock');
  await restarted.click('[data-days="0,1,2,3,4,5,6"]');
  await restarted.check('#allDay');
  assert.equal(
    await restarted.locator('#blockEffect').innerText(),
    'Saving keeps protection on with no end while this block stays on. It’s locked in right away until the end of ' +
      ahead[0].name +
      later,
  );
  assert.equal(await restarted.locator('#saveBlock').innerText(), 'Save and extend');
  await restarted.click('#cancelBlock');
  // Tomorrow and the day after, all day, say first that protection lasts to the end of the
  // day after. Saving locks in tomorrow at once, and the day after only once tomorrow begins.
  const extension =
    'extends protection to the end of ' +
    ahead[1].name +
    '. It’s locked in right away until the end of ' +
    ahead[0].name +
    later;
  await restarted.click('#addBlock');
  await restarted.click('#once');
  for (const { key } of ahead) {
    const day = restarted.locator(`#calendar [data-key="date:${key}"]`);
    if (!(await day.count())) await restarted.click('#nextMonth');
    await day.click();
  }
  await restarted.check('#allDay');
  assert.equal(await restarted.locator('#blockEffect').innerText(), 'Saving ' + extension);
  assert.equal(await restarted.locator('#saveBlock').innerText(), 'Save and extend');
  await restarted.click('#cancelBlock');
  // A block switched on elsewhere while its editor is open is replaced, not added again.
  await blocks.first().locator('.info').click();
  await browser.serviceWorkers()[0].evaluate(async () => {
    const { state } = await chrome.storage.local.get('state');
    state.schedule[0].on = true;
    await chrome.storage.local.set({ state });
  });
  await restarted.locator('#blocks .block:not(.off)').first().waitFor();
  await restarted.fill('#blockEnd', '22:15');
  await restarted.click('#saveBlock');
  await restarted.locator('#blockDialog').waitFor({ state: 'hidden' });
  const { state: edited } = await restarted.evaluate(() => chrome.storage.local.get('state'));
  assert.equal(edited.schedule.length, 3);
  assert.deepEqual([edited.schedule[0].end, edited.schedule[0].on], ['22:15', true]);
  // Saving returns focus to the block that was edited.
  assert.equal(await restarted.evaluate(() => document.activeElement?.dataset.key), 'edit:0');
  // Editing shows the saved dates. Switching the block off or removing it cannot end the protection.
  await blocks.nth(2).locator('.info').click();
  assert.equal(await restarted.locator('#blockHeading').innerText(), 'Edit block');
  assert.equal(await restarted.locator('#calendar [aria-pressed="true"]').count(), 1);
  await restarted.click('#cancelBlock');
  await blocks.nth(2).getByRole('switch').click();
  await restarted.locator('#blocks .block.off', { hasText: 'Today' }).waitFor();
  restarted.once('dialog', (prompt) => prompt.accept());
  await blocks.nth(2).locator('.remove').click();
  await blocks.nth(2).waitFor({ state: 'detached' });
  await restarted.keyboard.press('Escape');
  const { state: kept } = await restarted.evaluate(() => chrome.storage.local.get('state'));
  assert.equal(kept.schedule.length, 2);
  assert(kept.until > Date.now());
  await blocked('https://reddit.com/');
  console.log('A block for today started protection that switching off or removing it could not end');
  // Switching on such a block asks first, in the editor's words. Declining leaves it off.
  await browser.serviceWorkers()[0].evaluate(
    async (dates) => {
      const { state } = await chrome.storage.local.get('state');
      state.schedule = [{ days: [], dates, start: '00:00', end: '24:00', on: false }];
      await chrome.storage.local.set({ state });
    },
    ahead.map((d) => d.key),
  );
  await restarted.reload();
  await restarted.click('#hours');
  const asked = new Promise((resolve) =>
    restarted.once('dialog', async (prompt) => {
      resolve(prompt.message());
      await prompt.dismiss();
    }),
  );
  await blocks.first().getByRole('switch').click();
  assert.equal(await asked, 'This ' + extension + ' Continue?');
  await restarted.locator('#blocks .block.off').waitFor();
  assert.equal(await blocks.first().getByRole('switch').isChecked(), false);
  console.log('Saving or switching on a block says how far it extends protection and what locks in at once');
  // All-day dates back to back past tomorrow. Tomorrow's is committed, but a later
  // one carries protection on and says so instead of claiming it changes nothing.
  await browser.serviceWorkers()[0].evaluate(async () => {
    const { state } = await chrome.storage.local.get('state');
    const date = (n) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
        .map((x) => String(x).padStart(2, '0'))
        .join('-');
    };
    state.schedule = [1, 2, 3].map((n) => ({
      days: [],
      dates: [date(n)],
      start: '00:00',
      end: '24:00',
      on: true,
    }));
    await chrome.storage.local.set({ state });
  });
  await restarted.reload();
  await restarted.click('#hours');
  await blocks.first().locator('.info').click();
  assert.match(
    await restarted.locator('#blockEffect').innerText(),
    /^Protection is already on until .+, so this block changes nothing before then\. It doesn’t run after that\.$/,
  );
  await restarted.click('#cancelBlock');
  for (const index of [1, 2]) {
    await blocks.nth(index).locator('.info').click();
    assert.match(
      await restarted.locator('#blockEffect').innerText(),
      /^Protection is already on until .+\. This block then keeps it on until .+\.$/,
    );
    assert.equal(await restarted.locator('#saveBlock').innerText(), 'Save block');
    await restarted.click('#cancelBlock');
  }
  await restarted.keyboard.press('Escape');
  console.log('A block that carries protection past tomorrow says so');
  // A session that runs out, not one that was stopped, ends with a notification.
  await browser.serviceWorkers()[0].evaluate(async () => {
    const { state } = await chrome.storage.local.get('state');
    state.session = { started: Date.now() - 25 * 60000 - 2000, ends: Date.now() - 2000 };
    await chrome.storage.local.set({ state });
  });
  await restarted.reload();
  await restarted
    .locator('#start')
    .filter({ hasText: /^Start/ })
    .waitFor();
  let shown = {};
  for (let i = 0; i < 20 && !shown.session; i++) {
    shown = await browser.serviceWorkers()[0].evaluate(() => chrome.notifications.getAll());
    await restarted.waitForTimeout(100);
  }
  assert.deepEqual(shown, { session: true });
  console.log('A session that ran out ended with a notification');
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await rm(profile, { recursive: true, force: true });
}
