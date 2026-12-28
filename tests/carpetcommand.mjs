// Browser test for Carpet Command against a running server:
//   node tests/carpetcommand.mjs http://localhost:8450 [chromium|firefox|webkit]
// Two players on phone-sized screens and a watcher play on the real board. The host places all eight figures
// by tapping (real mouse taps, one figure at a time); the guest uses Place for me. Then the battle starts and
// each side selects a figure, moves it, previews a shot without firing, and passes. Checks that a player never
// gets the other side's hidden figures during setup, that a watcher sees all sixteen, that the page does not
// scroll sideways on a 390 px screen, and that no page error is raised. Fails on any page error.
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
let firePreviews = 0; // turns where a shot was previewed and the Fire button was checked on screen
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

/** A real tap at the centre of an element, so the test fails if the wrong thing is under the finger. */
async function tap(page, locator) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  assert.ok(box, 'the tap target is on screen');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** Taps a shaded square that is not under a figure's own tap circle, so the tap moves or aims rather than re-picks. */
async function tapSquare(page, name) {
  const tints = page.locator(`.cc-tint.${name}`);
  for (let i = 0; i < await tints.count(); i++) {
    const t = tints.nth(i);
    await t.scrollIntoViewIfNeeded();
    const box = await t.boundingBox();
    if (!box) continue;
    const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, [box.x + box.width / 2, box.y + box.height / 2]);
    if (hit === 'polygon') { await tap(page, t); return; }
  }
  assert.fail(`no free ${name} square to tap`);
}

/**
 * Previews a shot on a shaded fire square that is free. A shaded square holding a friendly figure re-picks that
 * figure instead of aiming, so no Cancel appears there; such squares are skipped. Returns false if none gave a preview.
 */
async function previewAtFreeSquare(page, name) {
  const tints = page.locator('.cc-tint.fire');
  for (let i = 0; i < await tints.count(); i++) {
    const t = tints.nth(i);
    await t.scrollIntoViewIfNeeded();
    const box = await t.boundingBox();
    if (!box) continue;
    const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, [box.x + box.width / 2, box.y + box.height / 2]);
    if (hit !== 'polygon') continue;
    await tap(page, t);
    const cancel = page.locator('.cc-confirm button:has-text("Cancel")');
    if (await cancel.waitFor({ state: 'visible', timeout: 700 }).then(() => true, () => false)) {
      await checkFireOnScreen(page, name);
      await cancel.click();
      return true;
    }
    // Re-picked a friendly figure: re-open Fire for the next candidate square.
    const fire = page.locator('.cc-actions button:has-text("Fire")');
    if (!(await fire.count()) || (await fire.isDisabled())) return false;
    await fire.click();
  }
  return false;
}

/** The Fire button must be on screen without scrolling (the card is pinned under the board on a phone). */
async function checkFireOnScreen(page, name) {
  const vp = page.viewportSize();
  const confirm = await page.locator('.cc-confirm button.primary').boundingBox();
  assert.ok(confirm && confirm.y >= 0 && confirm.y + confirm.height <= vp.height, `${name}: the Fire button is on screen (${JSON.stringify(confirm)} in ${vp.height} px)`);
  firePreviews++;
}

async function takeTurn(page, side, name) {
  await page.waitForSelector('.cc-status :text("Pick a figure")', { timeout: 15000 });
  // Placement is random, so a figure can be boxed in: try the side's figures until one can move.
  const figures = page.locator(`.cc-fig.${side} image`);
  // Preview a shot first, on any figure with a target (nothing is fired: the preview is cancelled). The Fire button
  // must sit on screen without a scroll, so the check runs as soon as there is a target.
  let previewed = false;
  for (let i = 0; i < await figures.count() && !previewed; i++) {
    await tap(page, figures.nth(i));
    const fireBtn = page.locator('.cc-actions button:has-text("Fire")');
    if (!(await fireBtn.count()) || (await fireBtn.isDisabled())) continue;
    await fireBtn.click();
    if (!(await page.locator('.cc-tint.fire').count())) { await fireBtn.click(); continue; }
    previewed = await previewAtFreeSquare(page, name);
  }
  let moved = false;
  for (let i = 0; i < await figures.count() && !moved; i++) {
    await tap(page, figures.nth(i));
    const move = page.locator('.cc-actions button:has-text("Move")');
    if (!(await move.count()) || (await move.isDisabled())) continue;
    await move.click();
    moved = await page.waitForSelector('.cc-tint.move', { timeout: 1000 }).then(() => true, () => false);
  }
  assert.ok(moved, `${side} has a figure that can move`);
  await tapSquare(page, 'move');
  // A shot is previewed and confirmed in two taps; this one is cancelled, so nothing is fired.
  const fire = page.locator('.cc-actions button:has-text("Fire")');
  if (await fire.count() && !(await fire.isDisabled()) && await page.locator('.cc-tint.fire').count()) {
    await fire.click();
    await previewAtFreeSquare(page, name);
  }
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

  // The host places all eight by tapping: pick the next figure from the tray, then tap a square in the back row.
  for (let x = 0; x < 8; x++) {
    await hp.locator('.cc-tray .cc-chip').first().click();
    await tap(hp, hp.locator(`.cc-setup polygon.cc-tap[data-x="${x}"][data-y="9"]`));
    await hp.waitForFunction(n => document.querySelectorAll('.cc-setup .cc-fig.green').length === n, x + 1, { timeout: 3000 });
  }
  assert.ok(await hp.locator('.cc-actions button.primary:has-text("Ready"):not([disabled])').count(), 'Ready is enabled after eight taps');
  await hp.click('.cc-actions button:has-text("Ready")');
  await gp.click('.cc-actions button:has-text("Place for me")');

  // The battle starts; each side sees only its own figures plus what it can see.
  await hp.waitForSelector('.cc-play');
  await gp.waitForSelector('.cc-play');
  const hostSees = await hp.locator('.cc-fig.brown').count();
  assert.ok(hostSees < 8, 'at the start the host cannot see all eight brown figures');
  const greenCount = await hp.locator('.cc-fig.green').count();
  assert.equal(greenCount, 8, 'the host sees its eight figures');
  // Health pips: one per point of maximum health, all full at the start (3 Troopers at 4, Dasher 3, Longshot 3, Lobber 4, Bulwark 7, Patcher 3 = 32).
  assert.equal(await hp.locator('.cc-fig.green .cc-pip').count(), 32, 'the host sees 32 health pips for its eight figures');
  assert.equal(await hp.locator('.cc-fig.green .cc-pip.on').count(), 32, 'every pip starts full');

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
    if (await hp.locator('.cc-status :text("Pick a figure")').count()) first = 'green';
    else if (await gp.locator('.cc-status :text("Pick a figure")').count()) first = 'brown';
    else await hp.waitForTimeout(100);
  }
  assert.ok(first, 'one side is asked to move first');
  const pages = { green: hp, brown: gp }; // the host sits in green, the guest in brown
  await takeTurn(pages[first], first, 'cc-turn1');
  const second = first === 'green' ? 'brown' : 'green';
  await takeTurn(pages[second], second, 'cc-turn2');

  // The watcher still sees all sixteen after the moves.
  await wp.waitForFunction(() => document.querySelectorAll('.cc-fig').length === 16, null, { timeout: 15000 });

  // Desktop width: the host's board draws the same figures and pips, with no sideways scroll.
  const dp = await open({ token: host.token, user: host.user }, { width: 1280, height: 800 });
  await dp.goto(`${base}/#/r/${room.code}`);
  await dp.waitForSelector('.cc-play', { timeout: 15000 });
  await dp.waitForFunction(() => document.querySelectorAll('.cc-fig.green .cc-pip').length === 32, null, { timeout: 15000 });
  const desktopSideways = await dp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(desktopSideways <= 1, `desktop page scrolls sideways by ${desktopSideways}px`);
  await shot(dp, 'cc-desktop');

  assert.deepEqual(errors, [], `page errors:\n${errors.join('\n')}`);
  console.log(`fire previews checked on screen: ${firePreviews}`);
  console.log('carpet command: setup secret, battle started, pips shown, fire button on screen, two turns, watcher sees 16, phone and desktop checked, no page errors');
} finally {
  await browser.close();
}
