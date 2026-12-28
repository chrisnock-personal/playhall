// Browser checks for what an admin does (#193): a report made from a room's
// dialog is dealt with, an account is suspended and restored, and an open room
// is closed. Run against a running server with made-up data:
//   ADMIN_USERNAME=... ADMIN_PASSWORD=... node tests/admin.mjs http://localhost:8450
// The admin account is required. Fails on any page error.
// CHROMIUM=/path/to/chrome uses another Chromium.
import assert from 'node:assert/strict';
import { launchMuted } from './mute.mjs';

const base = (process.argv[2] ?? 'http://localhost:8450').replace(/\/$/, '');
const out = process.env.SHOTS_DIR;
const adminUser = process.env.ADMIN_USERNAME;
const adminPass = process.env.ADMIN_PASSWORD;
assert.ok(adminUser && adminPass, 'set ADMIN_USERNAME and ADMIN_PASSWORD to an admin account');

async function api(path, body, token) {
  const res = await fetch(`${base}/api${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${path}: ${data.error}`);
  return data;
}

const id = Math.random().toString(36).slice(2, 7);
const password = 'admin-test-pw';
const host = await api('/auth/register', { username: `ad_h_${id}`, password, displayName: `Host ${id}` });
const other = await api('/auth/register', { username: `ad_o_${id}`, password, displayName: `Other ${id}` });
const admin = await api('/auth/login', { username: adminUser, password: adminPass });
const roomName = `Admin test ${id}`;
const { room } = await api('/rooms', { name: roomName, gameId: 'chess', hostSeat: 'white', listed: false }, host.token);

const browser = await launchMuted('chromium', process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const errors = [];
async function open(session, hash) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true });
  if (session) await ctx.addInitScript((s) => localStorage.setItem('playhall.session', JSON.stringify(s)), { token: session.token, user: session.user });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/${hash}`);
  return page;
}
async function signInForm(page, username) {
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.locator('.signin button.primary').click();
}

try {
  const hostPage = await open(host, `#/r/${room.code}`);
  await hostPage.waitForSelector('.board cg-board');

  // Someone else in the room reports it from the dialog.
  const reporter = await open(other, `#/r/${room.code}`);
  // The People tab: a button on the rail when the side panel is shrunk.
  await reporter.locator('.side-panel [role=tab]:has-text("People"), .rail-btn[title="People"]').first().click();
  await reporter.getByRole('button', { name: 'Report this room' }).click();
  const dialog = reporter.getByRole('dialog');
  await dialog.getByRole('radio').first().check();
  const details = `Made-up report ${id}`;
  await dialog.getByLabel('What happened (optional)').fill(details);
  await dialog.getByRole('button', { name: 'Send the report' }).click();
  await dialog.getByText('Thanks for telling us.').waitFor();

  const adminPage = await open(admin, '#/admin');
  const report = adminPage.locator('.admin-report', { hasText: details });
  await report.waitFor();
  await report.getByRole('button', { name: 'Mark as dealt with' }).click();
  await report.waitFor({ state: 'detached' });

  // Suspend an account: it can't sign in until the suspension is lifted.
  await adminPage.getByLabel('Find an account').fill(`ad_o_${id}`);
  const account = adminPage.locator('tr', { hasText: `ad_o_${id}` });
  await account.getByRole('button', { name: 'Suspend' }).click();
  await account.getByPlaceholder('Why (they’ll see it)').fill('Made-up reason');
  await account.getByRole('button', { name: 'Suspend' }).click();
  await account.getByText('Suspended', { exact: true }).waitFor();

  const blocked = await open(null, '#/');
  await signInForm(blocked, `ad_o_${id}`);
  await blocked.getByText('This account is suspended: Made-up reason').waitFor();

  await account.getByRole('button', { name: 'Lift' }).click();
  await account.getByRole('button', { name: 'Suspend' }).waitFor();
  const restored = await open(null, '#/');
  await signInForm(restored, `ad_o_${id}`);
  await restored.waitForSelector('.appbar');

  // Close the room: the host is told why.
  await adminPage.getByRole('button', { name: 'Refresh' }).last().click();
  const row = adminPage.locator('tr', { hasText: roomName });
  await row.getByRole('button', { name: 'Close room' }).click();
  await row.getByRole('button', { name: 'Yes, close it' }).click();
  await row.waitFor({ state: 'detached' });
  await hostPage.getByText('An admin closed this room.').first().waitFor();
  if (out) await adminPage.screenshot({ path: `${out}/admin.png`, fullPage: true });

  assert.deepEqual(errors, [], 'page errors');
  console.log('admin: ok');
} finally {
  await browser.close();
}
