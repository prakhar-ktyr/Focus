import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const profile = await mkdtemp(join(tmpdir(), 'focus-bridge-'));
const extension = join(profile, 'Extension');
const origin = 'chrome-extension://ofcanglkccdnofcfpjdflfjoheikglec/';
let browser, fixture;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function expectFile(name, expected) {
  for (let i = 0; i < 50; i++) {
    const data = await readFile(join(profile, name), 'utf8').catch(() => '');
    if (data.includes(expected)) return;
    await wait(120);
  }
  throw Error('Timed out waiting for ' + name + ' to contain ' + expected);
}
try {
  const check = join(profile, 'check');
  execFileSync('swiftc', [
    '-parse-as-library',
    'mac/AppPolicy.swift',
    'tests/AppPolicyTests.swift',
    '-o',
    check,
  ]);
  execFileSync(check, { stdio: 'inherit' });
  const prepare = join(profile, 'prepare');
  execFileSync('swiftc', ['-parse-as-library', 'mac/Setup.swift', 'tests/Prepare.swift', '-o', prepare]);
  execFileSync(prepare, [resolve('dist/Focus.app'), profile]);
  const fake = join(profile, 'Fixture.app/Contents');
  const exe = join(fake, 'MacOS/Fixture');
  await mkdir(join(fake, 'MacOS'), { recursive: true });
  await writeFile(
    join(fake, 'Info.plist'),
    `<?xml version="1.0"?><plist version="1.0"><dict>
  <key>CFBundleExecutable</key><string>Fixture</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleIdentifier</key><string>com.example.FocusFixture</string>
  </dict></plist>`,
  );
  execFileSync('swiftc', ['tests/Fixture.swift', '-o', exe]);
  fixture = spawn(exe, [profile]);
  await expectFile('visibility', 'visible');
  browser = await chromium.launchPersistentContext(profile, {
    env: { ...process.env, HOME: profile, CFFIXED_USER_HOME: profile },
    channel: 'chromium',
    headless: true,
    args: [
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-extensions-except=' + extension,
      '--load-extension=' + extension,
    ],
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(origin + 'index.html');
  await page.click('#hours');
  await page.click('#menu');
  await page.getByRole('button', { name: 'Disconnect Mac' }).waitFor();
  assert.equal(await page.evaluate(async () => (await chrome.storage.session.get('menu')).menu), 'connected');
  assert.equal(
    await page.evaluate(async () => (await chrome.storage.session.get('guardStatus')).guardStatus),
    true,
  );
  console.log('Chrome launched the bundled Swift companion and received its acknowledgement.');
  await page.click('#menu');
  await page.getByRole('button', { name: 'Connect menu bar' }).waitFor();
  assert.equal(await page.evaluate(async () => (await chrome.storage.session.get('menu')).menu), 'off');
  console.log('Disconnected cleanly.');
  await page.keyboard.press('Escape');
  const chosen = await page.evaluate(() =>
    chrome.runtime.sendMessage({
      type: 'bans',
      bans: { sites: [], apps: [{ name: 'Fixture', id: 'com.example.FocusFixture' }] },
    }),
  );
  assert.equal(chosen.state.bans.apps[0].name, 'Fixture');
  await page.click('#hours');
  await page.click('#menu');
  await page.getByRole('button', { name: 'Disconnect Mac' }).waitFor();
  await page.keyboard.press('Escape');
  const rulesFile = 'Library/Application Support/com.prakharktyr.focus/app-bans.json';
  await expectFile(rulesFile, 'com.example.FocusFixture');
  await page.evaluate(() => chrome.runtime.sendMessage({ type: 'start', minutes: 10 }));
  await expectFile('visibility', 'hidden');
  await page.evaluate(() => chrome.runtime.sendMessage({ type: 'hideMenu' }));
  await wait(150);
  assert.equal(await page.evaluate(async () => (await chrome.storage.session.get('menu')).menu), 'connected');
  console.log('macOS hid the selected fixture without quitting it.');
  await browser.close();
  browser = undefined;
  await writeFile(join(profile, 'show'), '');
  await wait(1300);
  await expectFile('visibility', 'hidden');
  console.log('App protection continued with Chrome closed.');
  const rules = JSON.parse(await readFile(join(profile, rulesFile), 'utf8'));
  // A scheduled block keeps apps hidden after the timer's lock has ended.
  rules.until = 0;
  rules.windows = [{ start: Date.now() - 1000, end: Date.now() + 60000 }];
  await writeFile(join(profile, rulesFile), JSON.stringify(rules));
  await wait(1300);
  await writeFile(join(profile, 'show'), '');
  await wait(1300);
  await expectFile('visibility', 'hidden');
  console.log('A scheduled block kept the app hidden after the lock ended.');
  rules.windows = [];
  await writeFile(join(profile, rulesFile), JSON.stringify(rules));
  await wait(1300);
  await writeFile(join(profile, 'show'), '');
  await expectFile('visibility', 'visible');
  console.log('App reopened after expiry.');
} finally {
  fixture?.kill();
  await browser?.close();
  await rm(profile, { recursive: true, force: true });
}
