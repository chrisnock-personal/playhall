// Browser test for Carpet Command against a running server:
//   node tests/carpetcommand.mjs http://localhost:8450 [chromium|firefox|webkit]
// Two players on phone-sized screens and a watcher play the first turns on
// the real board: both sides place (Place for me), the battle starts, each
// side moves a figure and passes. Checks that a player never gets the other
// side's hidden figures during setup, that a watcher sees all sixteen, that
// the page does not scroll sideways on a 390 px screen, and that no page
// error is raised. Fails on any page error.
import { ENGINES, launchMuted } from './mute.mjs';
import assert from 'node:assert/strict';

const base = (process.argv[2] ?? 'http://localhost:8450').replace(/\/$/, '');
const engine = (process.argv[3] ?? process.env.BROWSER ?? 'chromium').toLowerCase();
if (!ENGINES.includes(engine)) throw new Error(`Unknown browser ${engine}: use chromium, firefox or webkit`);
const out = process.env.SHOTS_DIR;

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
const host = await api('/auth/register', { username: `cc_${id}`, password: 'browser-test-pw', displayName: 'Sam' });
const { room } = await api('/rooms', { name: 'Carpet test', gameId: 'carpetcommand', hostSeat: 'green', listed: false, gameConfig: { fog: true } }, host.token);

const LAUNCH = {
  chromium: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  firefox: { firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true } },
  webkit: {},
};
const contextOptions = engine === 'webkit' ? { permissions: ['camera', 'microphone'] } : {};
const browser = await launchMuted(engine, LAUNCH[engine]);
console.log(`browser: ${engine} ${browser.version()}`);
const errors = [];
const PHONE = { width: 390, height: 844 };

async function open(session, viewport = PHONE) {
  const ctx = await browser.newContext({ viewport, ignoreHTTPSErrors: true, isMobile: false, ...contextOptions });
  if (session) await ctx.addInitScript((s) => localStorage.setItem('playhall.session', JSON.stringify(s)), session);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return page;
}
const shot = (page, name) => (out ? page.screenshot({ path: `${out}/${name}-${engine}.png`, fullPage: true }) : null);

async function takeTurn(page, side, name) {
  await page.waitForSelector('.cc-status :text("Your turn")', { timeout: 15000 });
  // Placement is random, so a figure can be boxed in: try the side's figures until one can move.
  const figures = page.locator(`.cc-fig.${side} :is(ellipse, rect)`);
  let moved = false;
  for (let i = 0; i < await figures.count() && !moved; i++) {
    await figures.nth(i).click({ force: true });
    moved = await page.waitForSelector('g.cc-tile.move', { timeout: 1000 }).then(() => true, () => false);
  }
  assert.ok(moved, `${side} has a figure that can move`);
  await page.locator('g.cc-tile.move').first().click();
  await page.waitForSelector('.cc-actions button:not([disabled]):has-text("Done")');
  await page.click('.cc-actions button:has-text("Done")');
  await page.waitForSelector('.cc-actions button:not([disabled]):has-text("End turn")');
  await shot(page, name);
  await page.click('.cc-actions button:has-text("End turn")');
}

try {
  // The host sits in green and the guest from the invite link takes brown.
  const hp = await open({ token: host.token, user: host.user });
  await hp.goto(`${base}/#/r/${room.code}`);
  await hp.waitForSelector('.cc-setup, .cc-play, .seats-panel', { timeout: 15000 });

  const gp = await open(null);
  await gp.goto(`${base}/#/r/${room.code}`);
  await gp.waitForSelector('.signin');
  await gp.fill('input[autocomplete="nickname"]', 'Alex');
  await gp.click('button.btn.primary.wide');
  await gp.waitForSelector('.signin', { state: 'detached', timeout: 15000 });
  await gp.click('button:has-text("Sit here")');
  await hp.waitForFunction(() => document.body.innerText.includes('Alex'), null, { timeout: 15000 });

  await hp.click('button:has-text("Start the game")');
  await gp.waitForSelector('.cc-setup');
  await hp.waitForSelector('.cc-setup');

  // Setup is secret: a player's board holds only its own figures.
  assert.equal(await gp.locator('.cc-fig.green').count(), 0, 'guest sees no green before placing');
  assert.equal(await gp.locator('.cc-fig.brown').count(), 0, 'no brown figures during setup');

  await hp.click('.cc-actions button:has-text("Place for me")');
  await gp.click('.cc-actions button:has-text("Place for me")');

  // The battle starts; each side sees only its own figures plus what it can see.
  await hp.waitForSelector('.cc-play');
  await gp.waitForSelector('.cc-play');
  const hostSees = await hp.locator('.cc-fig.brown').count();
  assert.ok(hostSees < 8, 'at the start the host cannot see all eight brown figures');
  const greenCount = await hp.locator('.cc-fig.green').count();
  assert.equal(greenCount, 8, 'the host sees its eight figures');

  // A watcher on a phone sees every figure.
  const wp = await open(null);
  await wp.goto(`${base}/#/r/${room.code}`);
  await wp.waitForSelector('.signin');
  await wp.fill('input[autocomplete="nickname"]', 'Kim');
  await wp.click('button.btn.primary.wide');
  await wp.waitForSelector('.cc-play');
  await wp.waitForFunction(() => document.querySelectorAll('.cc-fig').length === 16, null, { timeout: 15000 });
  const sideways = await wp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(sideways <= 1, `watcher page scrolls sideways by ${sideways}px on a 390 px phone`);
  await shot(wp, 'cc-watcher');

  // Two turns: green first or brown first, whoever is asked to move.
  let first = null;
  for (let i = 0; i < 150 && !first; i++) {
    if (await hp.locator('.cc-status :text("Your turn")').count()) first = 'green';
    else if (await gp.locator('.cc-status :text("Your turn")').count()) first = 'brown';
    else await hp.waitForTimeout(100);
  }
  assert.ok(first, 'one side is asked to move first');
  const pages = { green: hp, brown: gp }; // the host sits in green, the guest in brown
  await takeTurn(pages[first], first, 'cc-turn1');
  const second = first === 'green' ? 'brown' : 'green';
  await takeTurn(pages[second], second, 'cc-turn2');

  // The watcher still sees all sixteen after the moves.
  await wp.waitForFunction(() => document.querySelectorAll('.cc-fig').length === 16, null, { timeout: 15000 });

  assert.deepEqual(errors, [], `page errors:\n${errors.join('\n')}`);
  console.log('carpet command: setup secret, battle started, two turns, watcher sees 16, no sideways scroll, no page errors');
} finally {
  await browser.close();
}
