// Browser test against a running server (screens at phone and desktop widths):
//   node tests/screens.mjs http://localhost:8450 [chromium|firefox|webkit]
//
// Signs in a new sample account and opens the Rooms list, Leaderboards, the
// stats page, Tournaments and Settings at 360, 390 and 1280 px. Each page must
// show its heading, have no sideways scroll, and raise no page errors.
// Made-up sample data only. Admin (Platform settings) needs an admin account
// and stays covered by admin.mjs at desktop width.
import { ENGINES, launchMuted } from './mute.mjs';
import assert from 'node:assert/strict';

const base = (process.argv[2] ?? 'http://localhost:8450').replace(/\/$/, '');
const engine = (process.argv[3] ?? process.env.BROWSER ?? 'chromium').toLowerCase();
if (!ENGINES.includes(engine)) throw new Error(`Unknown browser ${engine}: use chromium, firefox or webkit`);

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

// Hash route, and the heading that must be visible on it.
const SCREENS = [
  ['#/', 'Rooms'],
  ['#/leaderboard', 'Leaderboards'],
  ['#/stats', null], // heading is the player's name; checked by selector below
  ['#/tournaments', 'Tournaments'],
  ['#/settings', 'Settings'],
];
const WIDTHS = [360, 390, 1280];

const id = Math.random().toString(36).slice(2, 7);
const user = await api('/auth/register', { username: `sc_${id}`, password: 'browser-test-pw', displayName: 'Sam' });
const browser = await launchMuted(engine);
console.log(`browser: ${engine} ${browser.version()}`);
const errors = [];

for (const width of WIDTHS) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, ignoreHTTPSErrors: true });
  await ctx.addInitScript((s) => localStorage.setItem('playhall.session', JSON.stringify(s)),
    { token: user.token, user: user.user });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${width}px: ${e}`));
  for (const [hash, heading] of SCREENS) {
    await page.goto(`${base}/${hash}`);
    const h1 = heading ? page.getByRole('heading', { level: 1, name: heading }) : page.locator('.stats-page h1');
    await h1.first().waitFor({ state: 'visible', timeout: 15000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `${hash} at ${width}px scrolls sideways by ${overflow}px`);
  }
  await ctx.close();
}

await browser.close();
assert.deepEqual(errors, [], 'no page errors');
console.log(`PASS (${engine}): Rooms, Leaderboards, stats, Tournaments and Settings fit 360, 390 and 1280 px`);
