import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const profile = await mkdtemp(join(tmpdir(), 'focus-bridge-'));
const extension = join(profile, 'Extension');
const origin = 'chrome-extension://ofcanglkccdnofcfpjdflfjoheikglec/';
let browser;
try {
  const prepare = join(profile, 'prepare');
  execFileSync('swiftc',['-parse-as-library','mac/Setup.swift','tests/Prepare.swift','-o',prepare]);
  execFileSync(prepare,[resolve('dist/Focus.app'), profile]);
  browser = await chromium.launchPersistentContext(profile, {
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
  await page.getByRole('button', { name: 'Hide menu bar icon' }).waitFor();
  assert.equal(await page.evaluate(async () => (await chrome.storage.session.get('menu')).menu), 'connected');
  console.log('Chrome launched the bundled Swift companion and received its acknowledgement.');
  await page.click('#menu');
  await page.getByRole('button', { name: 'Connect menu bar' }).waitFor();
  assert.equal(await page.evaluate(async () => (await chrome.storage.session.get('menu')).menu), 'off');
  console.log('Disconnected cleanly.');
} finally {
  await browser?.close();
  await rm(profile, { recursive: true, force: true });
}
