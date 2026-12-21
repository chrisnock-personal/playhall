// "Keep me logged in", in a real browser against a running server:
//   node tests/signin.mjs http://localhost:8450
// Closes and reopens the browser on one profile folder, which is the only way
// to see what a person sees. CHROMIUM=/path/to/chrome uses another Chromium.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchMutedProfile } from './mute.mjs';

const base = (process.argv[2] ?? 'http://localhost:8450').replace(/\/$/, '');
const out = process.env.SHOTS_DIR;
const profile = await mkdtemp(join(tmpdir(), 'playhall-signin-'));
const errors = [];
let ctx;
async function start() {
  ctx = await launchMutedProfile('chromium', profile, {
    ignoreHTTPSErrors: true, viewport: { width: 1100, height: 800 },
    ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
  });
  return tab();
}
async function tab(path = '/') {
  const p = await ctx.newPage();
  p.setDefaultTimeout(10_000);
  p.on('pageerror', (e) => errors.push(String(e)));
  await p.goto(base + path);
  await p.waitForSelector('.signin, .appbar');
  return p;
}
const signedIn = async (p) => (await p.locator('.signin').count()) === 0;
const box = (p) => p.getByLabel('Keep me logged in on this device');
const token = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('playhall.session') ?? 'null')?.token ?? null);

const username = `keep_${Math.random().toString(36).slice(2, 8)}`;
let password = 'signin-test-pw';
async function signIn(p, keep) {
  await p.getByLabel('Username').fill(username);
  await p.getByLabel('Password').fill(password);
  await box(p).setChecked(keep);
  await p.locator('.signin button.primary').click();
  await p.waitForSelector('.appbar');
}

try {
  let p = await start();
  assert.equal(await box(p).isChecked(), false, 'off to begin with');
  if (out) await p.screenshot({ path: `${out}/signin.png` });
  await p.getByRole('tab', { name: 'Join as a guest' }).click();
  assert.equal(await box(p).count(), 0, 'not offered to guests');
  await p.getByRole('tab', { name: 'Create account' }).click();
  await signIn(p, false);

  // Not ticked: a reload and a new tab stay signed in, closing the browser doesn't.
  await p.reload();
  assert.ok(await signedIn(await tab()), 'a new tab is signed in');
  await ctx.close();
  p = await start();
  assert.equal(await signedIn(p), false, 'not ticked: signed out after closing the browser');
  assert.equal(await token(p), null, 'and no token is left behind');

  // Ticked: still there after closing it, and the choice is remembered.
  await signIn(p, true);
  await ctx.close();
  p = await start();
  assert.ok(await signedIn(p), 'ticked: still signed in after closing the browser');

  // A new password keeps this device signed in, on other pages and after closing.
  await p.goto(`${base}/#/settings`);
  await p.getByLabel('Current password').fill(password);
  password = 'signin-test-pw-2';
  await p.getByLabel('New password (at least 8 characters)').fill(password);
  await p.getByLabel('New password again').fill(password);
  await p.getByRole('button', { name: 'Change password' }).click();
  await p.getByText('Password changed.').waitFor();
  const board = p.waitForResponse((r) => r.url().includes('/api/leaderboard'));
  await p.evaluate(() => { location.hash = '#/leaderboard'; });
  assert.equal((await board).status(), 200, 'the open page uses the new session');
  assert.ok(await signedIn(p));
  await ctx.close();
  p = await start();
  assert.ok(await signedIn(p), 'still kept after a new password');

  // Signing out ends it for good.
  await p.goto(`${base}/#/settings`);
  await p.getByRole('button', { name: 'Sign out' }).first().click();
  await p.waitForSelector('.signin');
  assert.equal(await box(p).isChecked(), true, 'the last choice is remembered');
  await ctx.close();
  p = await start();
  assert.equal(await signedIn(p), false, 'signed out stays signed out');
  assert.deepEqual(errors, []);
  console.log('ok: keep me logged in');
} finally {
  await ctx?.close().catch(() => {});
  await rm(profile, { recursive: true, force: true });
}
