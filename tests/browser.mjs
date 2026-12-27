// Browser test against a running server:
//   node tests/browser.mjs http://localhost:8450 [chromium|firefox|webkit]
// The engine can also come from BROWSER=firefox (default chromium; WebKit is
// Safari's engine). CHROMIUM=/path/to/chrome uses a browser other than
// Playwright's own Chromium. The device-settings check uses fake devices in
// all three: Chromium's by flags, Firefox's by preferences, and WebKit's mock
// devices (since #157).
//
// A host (account) and a guest (from the invite link) play a few moves on
// the real board, chat at the table, a watcher opens the room on a phone,
// the layout presets and room rules work, and the leaderboard and stats
// pages render. Fails on any page error.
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
const host = await api('/auth/register', { username: `br_${id}`, password: 'browser-test-pw', displayName: 'Sam' });
const { room } = await api('/rooms', { name: 'Browser test', gameId: 'chess', hostSeat: 'white', listed: false, gameConfig: { initialSeconds: 300, incrementSeconds: 3 } }, host.token);

// Fake microphone and camera (a beep and a test pattern), allowed without
// asking: Chromium by flags, Firefox by preferences, and WebKit by granting
// the context the camera and microphone (its mock devices, #10). launchMuted()
// adds the mute, and refuses WebKit outside CI unless it's on a null sink.
const LAUNCH = {
  chromium: {
    ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  },
  firefox: {
    firefoxUserPrefs: {
      'media.navigator.streams.fake': true,
      'media.navigator.permission.disabled': true,
    },
  },
  webkit: {},
};
const contextOptions = engine === 'webkit' ? { permissions: ['camera', 'microphone'] } : {};
const browser = await launchMuted(engine, LAUNCH[engine]);
console.log(`browser: ${engine} ${browser.version()}`);
const errors = [];
async function open(session, viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport, ignoreHTTPSErrors: true, ...contextOptions });
  if (session) await ctx.addInitScript((s) => localStorage.setItem('playhall.session', JSON.stringify(s)), session);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return page;
}
const shot = (page, name) => (out ? page.screenshot({ path: `${out}/${name}-${engine}.png` }) : null);

// Click-to-move on chessground: squares from the board's bounding box.
async function move(page, from, to, flipped) {
  const b = await page.locator('.board cg-board').boundingBox();
  const s = b.width / 8;
  const at = (sq) => {
    let f = sq.charCodeAt(0) - 97, r = Number(sq[1]) - 1;
    if (flipped) { f = 7 - f; r = 7 - r; }
    return { x: b.x + s * f + s / 2, y: b.y + b.height - s * r - s / 2 };
  };
  const a = at(from), c = at(to);
  await page.mouse.click(a.x, a.y);
  await page.mouse.click(c.x, c.y);
}

try {
  const hp = await open({ token: host.token, user: host.user });
  await hp.goto(`${base}/#/r/${room.code}`);
  await hp.waitForSelector('.board cg-board');

  // A guest arrives from the invite link.
  const gp = await open(null);
  await gp.goto(`${base}/#/r/${room.code}`);
  await gp.waitForSelector('.signin');
  await gp.fill('input[autocomplete="nickname"]', 'Alex');
  await gp.click('button.btn.primary.wide');
  await gp.waitForSelector('.board cg-board');
  await gp.click('.player-strip button:has-text("Sit here")');

  await hp.click('button:has-text("Start the game")');
  await gp.waitForSelector('.pill.playing');
  // The players panel goes compact for the game, moving the board: clicks
  // must still land on the right squares.
  await hp.waitForSelector('.seats-panel.compact');
  await gp.waitForSelector('.seats-panel.compact');

  await move(hp, 'e2', 'e4', false);
  await gp.waitForSelector('.board square.last-move');
  await move(gp, 'e7', 'e5', true);
  await hp.waitForFunction(() => document.querySelectorAll('.clock.running').length > 0);
  await move(hp, 'g1', 'f3', false);

  // In play, the players panel is compact and, on a window this size, the
  // chat is a rail until opened; the full players panel opens out again.
  await gp.waitForSelector('.side-panel.rail');
  await gp.click('.rail-btn[title="Table"]');
  await gp.click('[aria-label="Show the players panel in full"]');
  await gp.waitForSelector('.seats-panel:not(.compact) .seat-card');
  await gp.fill('#msg-table', 'Knight already?');
  await gp.press('#msg-table', 'Enter');
  await hp.click('.rail-btn[title="Table"]');
  await hp.waitForSelector('.chat .msg-text:has-text("Knight already?")');

  await gp.click('.tabs [role=tab]:has-text("Moves")');
  await gp.waitForFunction(() => document.querySelectorAll('.moves li').length === 2);
  await shot(hp, 'room-host');

  // Layouts and room rules.
  await hp.click('.segmented.small button:has-text("Focus")');
  await hp.waitForSelector('.room-top-compact');
  await hp.waitForSelector('.side-panel.rail');
  await hp.click('[aria-label="Show the top bar"]');
  await hp.click('.segmented.small button:has-text("Default")');
  await hp.click('button:has-text("Room rules")');
  await hp.waitForSelector('dialog[open]');
  await hp.keyboard.press('Escape');

  // A watcher on a phone sees the board but can't move.
  const wp = await open(null, { width: 390, height: 844 });
  await wp.goto(`${base}/#/r/${room.code}`);
  await wp.fill('input[autocomplete="nickname"]', 'Priya');
  await wp.click('button.btn.primary.wide');
  await wp.waitForSelector('.board cg-board');
  assert.equal(await wp.locator('.pill.role-watch').count(), 1);
  await shot(wp, 'phone-watcher');

  // Resigning ends the game; guests' games don't count, and the card says so.
  await gp.click('button:has-text("Resign")');
  await gp.click('button:has-text("Yes, resign")');
  await hp.waitForSelector('.result-card:has-text("guest")');

  // A private room asks for its password, then lets you in.
  const priv = (await api('/rooms', { name: 'Private test', gameId: 'chess', listed: false, password: 'open sesame' }, host.token)).room;
  const xp = await open(null);
  await xp.goto(`${base}/#/r/${priv.code}`);
  await xp.fill('input[autocomplete="nickname"]', 'Kai');
  await xp.click('button.btn.primary.wide');
  await xp.waitForSelector('h1:has-text("This room is private")');
  await xp.fill('input[type=password]', 'wrong');
  await xp.click('button:has-text("Go in")');
  await xp.waitForSelector('.form-error');
  errors.splice(0, errors.length, ...errors.filter((e) => !/403/.test(e)));   // the browser logs the refused request
  await xp.fill('input[type=password]', 'open sesame');
  await xp.click('button:has-text("Go in")');
  await xp.waitForSelector('.board cg-board');

  // Leaderboard and stats pages.
  await hp.goto(`${base}/#/leaderboard`);
  await hp.waitForSelector('.board-page h1');
  await hp.goto(`${base}/#/stats`);
  await hp.waitForSelector('.stats-page h1');

  assert.deepEqual(errors, [], 'no errors in the browser');
  // Settings: choose a microphone and camera, see the level move and the
  // camera preview, and the choice is remembered.
  const secure = base.startsWith('https:') || /localhost|127\.0\.0\.1/.test(base);
  if (secure) {
    const sp = await open({ token: host.token, user: host.user });
    await sp.goto(`${base}/#/settings`);
    // With the fake-UI flag permission is already granted, so the list fills
    // in by itself; only if it doesn't, use the Allow step.
    await sp.waitForSelector('.devices');
    const listed = () => sp.waitForFunction(() => document.querySelectorAll('#dev-audioinput option').length > 1, null, { timeout: 8000 });
    await listed().catch(async () => { await sp.getByRole('button', { name: 'Allow microphone and camera' }).click(); await listed(); });
    await sp.waitForFunction(() => document.querySelectorAll('#dev-audioinput option').length > 1);
    const mics = await sp.locator('#dev-audioinput option').allInnerTexts();
    // Chromium names its fake devices "Fake ..." and WebKit "Mock ..."; Firefox's have other names.
    if (engine === 'chromium') assert.ok(mics.some((m) => /fake/i.test(m)), `fake microphones listed: ${mics}`);
    if (engine === 'webkit') assert.ok(mics.some((m) => /mock/i.test(m)), `mock microphones listed: ${mics}`);
    // A click first, as a person would: some browsers hold audio back until then.
    await sp.locator('.settings-page h1').click();
    const meter = sp.waitForFunction(() => Number(document.querySelector('.mic-meter')?.getAttribute('aria-valuenow')) > 0, null, { timeout: 8000 });
    // Firefox on a machine with no sound system (CI) can't run Web Audio, so
    // its meter stays still; it moves on a real desktop (checked on the PC).
    if (engine === 'firefox') await meter.catch(() => console.log('skipped: the level meter (no audio system for firefox here)'));
    else await meter;
    // Chromium fakes several microphones; Firefox may fake only one, and
    // then there's no other to choose and remember.
    const several = (await sp.locator('#dev-audioinput option').count()) > 2;
    let secondName = null;
    if (several) {
      const secondOpt = sp.locator('#dev-audioinput option').nth(2);
      const second = await secondOpt.getAttribute('value');
      secondName = await secondOpt.innerText();
      await sp.selectOption('#dev-audioinput', second);
    }
    await sp.getByRole('button', { name: 'Preview' }).click();
    await sp.waitForFunction(() => (document.querySelector('.cam-preview')?.videoWidth ?? 0) > 0);
    await shot(sp, 'settings-devices');
    if (several) {
      await sp.reload();
      // Safari lists the devices again only once the page asks for them: the Allow step.
      await sp.waitForSelector('.devices');
      await listed().catch(async () => { await sp.getByRole('button', { name: 'Allow microphone and camera' }).click(); await listed(); });
      // The browser may give the device a new id after a reload: it's found again by name.
      assert.equal(await sp.locator('#dev-audioinput option:checked').innerText(), secondName, 'the chosen microphone is remembered');
    } else console.log(`skipped: remembering a second microphone (${engine} fakes only one)`);
  }

  // Top bar: no theme picker any more, at phone and desktop width. The theme
  // is changed on Settings (Appearance), which applies and is remembered.
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    const tp = await open({ token: host.token, user: host.user }, viewport);
    await tp.goto(`${base}/#/`);
    await tp.waitForSelector('.appbar');
    assert.equal(await tp.locator('.appbar .theme-picker').count(), 0, `no theme picker in the top bar at ${viewport.width}px`);
    assert.ok(await tp.getByRole('button', { name: 'Sign out' }).isVisible(), `Sign out is visible in the top bar at ${viewport.width}px`);
    assert.ok(await tp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll at ${viewport.width}px`);
    await shot(tp, `topbar-${viewport.width}`);
  }
  const sp2 = await open({ token: host.token, user: host.user });
  await sp2.goto(`${base}/#/settings`);
  await sp2.waitForSelector('.settings-page h1');
  await sp2.waitForSelector('.devices');
  await sp2.waitForSelector('.settings-page .theme-picker select');
  await sp2.locator('.settings-page .theme-picker select').selectOption('dark');
  assert.equal(await sp2.evaluate(() => document.documentElement.dataset.theme), 'dark', 'choosing dark on Settings applies the theme');
  assert.equal(await sp2.evaluate(() => localStorage.getItem('playhall.theme')), 'dark', 'the Settings theme is remembered');
  await sp2.locator('.settings-page .theme-picker select').selectOption('light');
  assert.equal(await sp2.evaluate(() => document.documentElement.dataset.theme), 'light', 'choosing light on Settings applies the theme');
  await sp2.locator('.settings-page .theme-picker select').selectOption('auto');
  assert.equal(await sp2.evaluate(() => document.documentElement.dataset.theme), undefined, 'choosing system on Settings removes the override');
  assert.deepEqual(errors, [], 'no errors in the browser (top bar and theme)');

  // First-run copy on phones (#191): the game field shows only the game's name,
  // the practice button has its shorter text, and the empty-room hint no longer
  // says "on the right".
  const lp = await open({ token: host.token, user: host.user }, { width: 390, height: 844 });
  await lp.goto(`${base}/#/`);
  await lp.waitForSelector('.appbar');
  const picker = lp.locator('.game-picker .combo-input');
  await picker.click();
  await picker.fill('Chess');
  await picker.press('Enter');
  await lp.waitForFunction(() => document.querySelector('.game-picker .combo-input')?.placeholder === 'Chess');
  assert.equal(await picker.getAttribute('placeholder'), 'Chess', 'the game field shows only the game name');
  const learn = lp.locator('.learn-btn');
  if (await learn.count()) {
    assert.equal((await learn.innerText()).trim(), 'Learn by playing: practice with a coach', 'the practice button has the shorter text');
  } else console.log(`skipped: practice button text (${engine}: no practice button for this game)`);
  const emptyHint = lp.locator('p.empty', { hasText: 'right now.' });
  if (await emptyHint.count()) {
    const hint = await emptyHint.innerText();
    assert.ok(!hint.includes('on the right'), 'the empty-room hint does not say "on the right"');
  } else console.log(`skipped: empty-room hint (${engine}: rooms are listed)`);
  await shot(lp, 'lobby-phone');
  await lp.close();

  console.log(`PASS (${engine}): a game on the real board, chat, layouts, room rules, a phone watcher, the result card, a private room, leaderboards and stats, device settings, the top bar and theme on Settings, and the first-run copy on phones`);
} finally {
  await browser.close();
}
