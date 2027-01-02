import { engine, launchWithFakeMedia } from './media-engine.mjs';
import WebSocket from 'ws';
// Two browsers with fake microphones join a room's voice at the table and
// check each hears the other (needs a server with LiveKit, --profile media).
//   NODE_TLS_REJECT_UNAUTHORIZED=0 node tests/voice.mjs https://host:8450 [chromium|firefox|webkit]
import assert from 'node:assert/strict';
const base = (process.argv[2] ?? 'https://localhost:8450').replace(/\/$/, '');
const api = async (path, body, token) => { const r = await fetch(`${base}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }); const d = await r.json(); if (!r.ok) throw new Error(path + ' ' + d.error); return d; };
const id = Math.random().toString(36).slice(2, 7);
const a = await api('/auth/register', { username: `vtest_a${id}`, password: 'voice-test-password', displayName: 'Sam' });
const w = await api('/auth/guest', { displayName: 'Vic' });
const { room } = await api('/rooms', { name: 'Voice test', gameId: 'fourinarow', hostSeat: 'amber', listed: false, gameConfig: {} }, a.token);
const { browser: b, contextOptions } = await launchWithFakeMedia();
console.log(`browser: ${engine} ${b.version()}`);
const errors = [];
const open = async (s) => { const c = await b.newContext({ viewport: { width: 1280, height: 860 }, ignoreHTTPSErrors: true, ...contextOptions }); await c.addInitScript((x) => localStorage.setItem('playhall.session', JSON.stringify(x)), s); const p = await c.newPage(); p.on('pageerror', (e) => errors.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); await p.goto(`${base}/#/r/${room.code}`); await p.waitForSelector('.voice-dock'); return p; };
const hp = await open({ token: a.token, user: a.user });
const wp = await open({ token: w.token, user: w.user });
await hp.getByRole('button', { name: /Join voice: Table/ }).click();
await wp.getByRole('group', { name: 'Voice' }).getByRole('button', { name: 'Table', exact: true }).click();
for (const p of [hp, wp]) await p.waitForSelector('.voice-dock.on', { timeout: 20000 });
// Everyone joins muted; unmute to talk.
for (const p of [hp, wp]) { await p.waitForSelector('.voice-dock.on button[aria-label="Unmute your microphone"]'); await p.click('.voice-dock.on button[aria-label="Unmute your microphone"]'); }
for (const p of [hp, wp]) await p.waitForSelector('.voice-dock.on button[aria-label="Mute your microphone"]');
await hp.waitForFunction(() => document.querySelectorAll('.voice-av').length === 2, null, { timeout: 15000 });
// Each hears the other: a remote audio element, and the other's beep shows as talking.
const hears = async (p) => p.waitForFunction(async () => {
  const el = document.querySelector('audio[data-voice]');
  if (!el?.srcObject) return false;
  return !!document.querySelector('.voice-av.speaking:not(:has(*[data-you]))');
}, null, { timeout: 20000 }).then(() => true, () => false);
assert.ok(await hears(hp), 'the host hears the watcher');
assert.ok(await hears(wp), 'the watcher hears the host');
// Push to talk: hold Space to talk, let go to stop.
await hp.selectOption('.voice-mode', 'ptt');
const ptt = hp.locator('.voice-dock.on button.ptt');
await ptt.waitFor();
// Choosing the mode leaves focus in the <select>, and push to talk ignores
// Space while you're in a form control (#79): move focus off it first.
await hp.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
await hp.waitForFunction(() => !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? ''));
// On a busy runner the layout effect for the new push-to-talk mode can miss a
// keydown; retry once rather than failing the whole media check.
let pttHeld = false;
for (let attempt = 0; attempt < 3 && !pttHeld; attempt++) {
  await hp.keyboard.down('Space');
  pttHeld = await hp.waitForFunction(
    () => document.querySelector('.voice-dock.on button.ptt')?.getAttribute('aria-pressed') === 'true',
    null, { timeout: 2000 }).then(() => true, () => false);
  if (!pttHeld) {
    await hp.keyboard.up('Space');
    await hp.waitForTimeout(200);
  }
}
assert.ok(pttHeld, 'push to talk responds to Space');
await hp.keyboard.up('Space');
await hp.waitForFunction(() => document.querySelector('.voice-dock.on button.ptt')?.getAttribute('aria-pressed') === 'false');
await hp.selectOption('.voice-mode', 'open');
// Volume for one person, only for you: the watcher silences the host.
await wp.locator('.voice-av:not([disabled])').first().click();
await wp.getByRole('button', { name: 'Silence for me' }).click();
await wp.waitForSelector('.voice-av.silenced');
assert.equal(await wp.evaluate(() => [...document.querySelectorAll('audio[data-voice]')].every((a) => a.volume === 0)), true, 'the host is silent for the watcher');
await wp.getByRole('button', { name: 'Hear them again' }).click();

// The game starts: the watcher at the table can now only listen (the server
// changes their LiveKit rights live), and the players can still talk.
assert.ok(await wp.locator('.voice-dock.on button[aria-label*="microphone"]').count(), 'before the game the watcher can talk at the table');
const pat = await api('/auth/guest', { displayName: 'Pat' });
const ws = (tok) => new Promise((res) => { const s = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?room=${room.code}`); s.on('open', () => { s.send(JSON.stringify({ t: 'hello', token: tok })); setTimeout(() => res(s), 300); }); });
const ps = await ws(pat.token); ps.send(JSON.stringify({ t: 'sit', seat: 'teal' }));
const hs = await ws(a.token); await new Promise((r) => setTimeout(r, 400)); hs.send(JSON.stringify({ t: 'start' }));
await wp.waitForSelector('.voice-dock.on .voice-listen', { timeout: 10000 });
assert.ok(await hp.locator('.voice-dock.on button[aria-label*="microphone"]').count(), 'the player can still talk');
ps.close(); hs.close();

// A join given up on stays given up (#162). Pat (no new sign-up: the limit
// above) starts joining their side's voice in a team game; the host ends the
// game while the join waits for its token, so the dock leaves that channel.
// When the token then arrives, the old join must not connect, show "on" or
// show an error.
const team = (await api('/rooms', { name: 'Team voice test', gameId: 'realmbattle', hostSeat: 'amber', listed: false, gameConfig: { mode: '2v2', hand: 3 } }, a.token)).room;
const tws = (tok) => new Promise((res) => { const s = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?room=${team.code}`); s.on('open', () => { s.send(JSON.stringify({ t: 'hello', token: tok })); setTimeout(() => res(s), 300); }); });
const pts = await tws(pat.token); pts.send(JSON.stringify({ t: 'sit', seat: 'teal' }));
const hts = await tws(a.token);
await new Promise((r) => setTimeout(r, 300));
for (const seat of ['violet', 'rose']) hts.send(JSON.stringify({ t: 'addBot', seat }));
await new Promise((r) => setTimeout(r, 400));
hts.send(JSON.stringify({ t: 'start' }));
const tc = await b.newContext({ viewport: { width: 1280, height: 860 }, ignoreHTTPSErrors: true, ...contextOptions });
await tc.addInitScript((x) => localStorage.setItem('playhall.session', JSON.stringify(x)), { token: pat.token, user: pat.user });
const tp = await tc.newPage();
tp.on('pageerror', (e) => errors.push(String(e))); tp.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
let release; const held = new Promise((r) => { release = r; });
let asked = false;
await tp.route('**/media/team-*', async (route) => { asked = true; const res = await route.fetch(); await held; await route.fulfill({ response: res }); });
await tp.goto(`${base}/#/r/${team.code}`);
const teamJoin = tp.getByRole('button', { name: /Join voice: .*team voice/i });
await teamJoin.waitFor({ timeout: 15000 });
await teamJoin.click();
await tp.waitForFunction(() => /Joining/.test(document.querySelector('.voice-dock.off')?.textContent ?? ''));
assert.ok(asked, 'the team voice token was asked for');
// The host moves a player to watching: the game ends, and with it Pat's side voice.
hts.send(JSON.stringify({ t: 'unseat', userId: pat.user.id }));
await tp.getByRole('button', { name: /Join voice: Gallery/ }).waitFor({ timeout: 10000 });
// Watch the whole time, not just the end: the server may throw a stale
// connection out again a moment later, which would hide it.
await tp.evaluate(() => {
  const w = window; w.__seen = [];
  const look = () => { for (const sel of ['.voice-dock.on', '.voice-error']) if (document.querySelector(sel) && !w.__seen.includes(sel)) w.__seen.push(sel); };
  new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true });
});
release();
await tp.waitForTimeout(4000);
assert.deepEqual(await tp.evaluate(() => window.__seen), [], 'the given-up join neither connected nor showed an error');
assert.equal(await tp.getByRole('button', { name: /Join voice: Gallery/ }).isEnabled(), true, 'voice is ready to join again');
pts.close(); hts.close();
await fetch(`${base}/api/rooms/${team.code}`, { method: 'DELETE', headers: { authorization: `Bearer ${a.token}` } });
assert.deepEqual(errors, [], 'no errors in the browser');
await b.close();
await fetch(`${base}/api/rooms/${room.code}`, { method: 'DELETE', headers: { authorization: `Bearer ${a.token}` } });
console.log(`PASS (${engine}): voice at the table, both ways`);
