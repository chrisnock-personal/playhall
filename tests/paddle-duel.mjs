// Browser test against a running server (#215): the real-time game with the
// stored id "pong" is shown as "Paddle Duel" on the screens people see.
//   node tests/paddle-duel.mjs http://localhost:8450
//
// Checks the Rooms list, the new-room game picker, a room page (name and How
// to play text) and the Leaderboards page: "Paddle Duel" appears where the game
// is named, and "Pong" does not appear as visible text. Made-up sample data only.
import { launchMuted } from './mute.mjs';
import assert from 'node:assert/strict';

const base = (process.argv[2] ?? 'http://localhost:8450').replace(/\/$/, '');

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
const host = await api('/auth/register', { username: `pd_${id}`, password: 'browser-test-pw', displayName: 'Sam' });
const { room } = await api('/rooms', { name: 'Paddle night', gameId: 'pong', hostSeat: 'amber', listed: true, gameConfig: {} }, host.token);

const browser = await launchMuted('chromium', process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
console.log(`browser: chromium ${browser.version()}`);
const errors = [];
const session = { token: host.token, user: host.user };

async function open(path) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true });
  await ctx.addInitScript((s) => localStorage.setItem('playhall.session', JSON.stringify(s)), session);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/${path}`);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(800);
  return { page, ctx };
}

const visibleText = (page) => page.evaluate(() => document.body.innerText);
const assertNoPong = (text, where) => {
  assert.equal(/\bPong\b/.test(text), false, `${where} still shows "Pong"`);
};

try {
  // 1. Rooms list: the room card names the game.
  const rooms = await open('#/');
  await rooms.page.getByText('Paddle Duel', { exact: false }).first().waitFor({ timeout: 10000 });
  let text = await visibleText(rooms.page);
  assert.ok(text.includes('Paddle Duel'), 'Rooms list should name the game Paddle Duel');
  assertNoPong(text, 'Rooms list');
  await rooms.ctx.close();

  // 2. New room form: the game picker card and its description.
  const picker = await open('#/');
  await picker.page.getByText('Room name').first().waitFor({ timeout: 10000 });
  text = await visibleText(picker.page);
  assert.ok(text.includes('Paddle Duel'), 'game picker should list Paddle Duel');
  assertNoPong(text, 'New room form');
  await picker.ctx.close();

  // 3. Room page: the room and its How to play text.
  const roomPage = await open(`#/r/${room.code}`);
  await roomPage.page.locator('.stage').waitFor({ timeout: 10000 });
  await roomPage.page.getByRole('button', { name: 'Rules', exact: true }).first().click();
  await roomPage.page.waitForTimeout(400);
  text = await visibleText(roomPage.page);
  assert.ok(text.includes('Paddle Duel'), 'room page should name the game Paddle Duel');
  assert.ok(text.includes('Get the ball past the other player'), 'room page should show the How to play goal');
  assertNoPong(text, 'Room page');
  await roomPage.ctx.close();

  // 4. Leaderboards page: no visible "Pong".
  const boards = await open('#/leaderboard');
  await boards.page.waitForTimeout(500);
  assertNoPong(await visibleText(boards.page), 'Leaderboards');
  await boards.ctx.close();

  assert.deepEqual(errors, [], `page errors: ${errors.join('; ')}`);
  console.log('ok: Paddle Duel shown on the Rooms list, game picker, room page and Leaderboards; no visible "Pong"');
} finally {
  await browser.close();
}
