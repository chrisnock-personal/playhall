// The "notify me when it is my turn" setting (#194), in a real Chromium at
// phone (390 px) and desktop (1280 px) widths:
//   node tests/turn-notify.mjs http://localhost:8450
// Turns it on (permission granted) and off again, checks the choice is
// saved in this browser, and that the page does not scroll sideways. Fails on
// any page error.
import { launchMuted } from './mute.mjs';
import assert from 'node:assert/strict';

const base = (process.argv[2] ?? 'http://localhost:8450').replace(/\/$/, '');
const out = process.env.SHOTS_DIR;

async function api(path, body) {
  const res = await fetch(`${base}/api${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${path}: ${data.error}`);
  return data;
}

const id = Math.random().toString(36).slice(2, 7);
const session = await api('/auth/register', { username: `tn_${id}`, password: 'browser-test-pw', displayName: 'Sam' });
const browser = await launchMuted('chromium', {
  ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
});
const errors = [];

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
  const label = `${viewport.width}px`;
  const ctx = await browser.newContext({ viewport, ignoreHTTPSErrors: true, permissions: ['notifications'] });
  await ctx.addInitScript((s) => localStorage.setItem('playhall.session', JSON.stringify(s)), { token: session.token, user: session.user, keep: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (e) => errors.push(`${label}: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${label}: ${m.text()}`); });

  await page.goto(`${base}/#/settings`);
  const box = page.getByRole('checkbox', { name: /Notify me when it is my turn/ });
  await box.waitFor();
  assert.equal(await box.isChecked(), false, `${label}: off by default`);
  assert.equal(await page.evaluate(() => localStorage.getItem('playhall.turnNotify')), null, `${label}: nothing saved before a choice`);

  await box.check();
  await page.waitForFunction(() => localStorage.getItem('playhall.turnNotify') === '1');
  assert.equal(await box.isChecked(), true, `${label}: on after switching on`);

  // Reload: the choice is kept in this browser.
  await page.reload();
  await box.waitFor();
  assert.equal(await box.isChecked(), true, `${label}: kept after a reload`);

  await box.uncheck();
  await page.waitForFunction(() => localStorage.getItem('playhall.turnNotify') === '0');
  assert.equal(await box.isChecked(), false, `${label}: off after switching off`);

  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(sideways <= 0, `${label}: page scrolls sideways by ${sideways}px`);

  if (out) await page.screenshot({ path: `${out}/turn-notify-${viewport.width}.png`, fullPage: true });
  console.log(`ok ${label}`);
  await ctx.close();
}

await browser.close();
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log('turn-notify browser test passed');
