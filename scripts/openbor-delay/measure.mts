// OpenBOR four-player delay test (#7, #174): the numbers in docs/openbor.md
// ("Through a LiveKit room, four players") come from this. Four muted headless
// Chromium pages (page.ts) each join a room's table channel as one seated
// player, send their buttons as LiveKit data 60 times a second, press jump, and
// time until the engine's log viewer is on screen. Escape (sent with xdotool to
// the runner's own virtual display) closes the viewer between tries.
//
// Needs a runner at the engine's start menu, sending into the room:
//   OPENBOR_LIVEKIT=1 OPENBOR_STREAM=1 OPENBOR_ROOM=TEST7 \
//   OPENBOR_SEATS=1=tester-1,2=tester-2,3=tester-3,4=tester-4 \
//   PLAYHALL_OPENBOR_SPIKE=1 OPENBOR_BIN=/path/to/OpenBOR npm run openbor:spike
// then, with the same LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET:
//   OPENBOR_ROOM=TEST7 OPENBOR_DISPLAY=:97 npx tsx scripts/openbor-delay/measure.mts
//
// The player tokens are made here, signed with the LiveKit key and secret, for
// identities tester-1..4 with canPublishData. Playhall's own player tokens don't
// grant canPublishData yet (in-room controls are a later step), so this can't
// use them. If a Playhall server shares that LiveKit, list the runner in its
// OPENBOR_KNOWN_RUNNERS (TEST7=97), or room sync removes it from the table.
//
// OPENBOR_DISPLAY must be the runner's own Xvfb display: Escape is sent there,
// so on any other display it would press Escape in whatever is open on it.
//
// Sound: the browsers start muted (tests/mute.mjs) and the page plays the
// game's sound at volume 0. The runner keeps the engine's sound on its own null
// sink. Env: TRIALS (default 20 per player), RESULTS (a JSON file to write).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';
import { AccessToken } from 'livekit-server-sdk';
import { launchMuted } from '../../tests/mute.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const TRIALS = Number(process.env.TRIALS ?? 20);
const CODE = process.env.OPENBOR_ROOM ?? 'TEST7';
const ROOM = `${CODE}:table`;
const DISPLAY = process.env.OPENBOR_DISPLAY ?? ':97';
const WS_URL = (process.env.LIVEKIT_URL ?? 'http://127.0.0.1:7880').replace(/^http(s?):\/\//i, 'ws$1://');
const { LIVEKIT_API_KEY: apiKey, LIVEKIT_API_SECRET: apiSecret } = process.env;
if (!apiKey || !apiSecret) throw new Error('Set LIVEKIT_API_KEY and LIVEKIT_API_SECRET (the same as the runner).');
const JUMP = 'jump';
const xenv = { ...process.env, DISPLAY };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'openbor-delay-'));
// Removed however the run ends, short of being killed.
process.on('exit', () => fs.rmSync(work, { recursive: true, force: true }));
const bundle = path.join(work, 'bundle.js');
await build({ entryPoints: [path.join(here, 'page.ts')], bundle: true, format: 'iife', outfile: bundle, logLevel: 'error' });
const server = http.createServer((req, res) => {
  if (req.url === '/bundle.js') { res.setHeader('content-type', 'text/javascript'); res.end(fs.readFileSync(bundle)); return; }
  res.setHeader('content-type', 'text/html'); res.end('<!doctype html><body style="margin:0;background:#000"><script src="/bundle.js"></script></body>');
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const pageUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;

async function token(identity: string): Promise<string> {
  const at = new AccessToken(apiKey, apiSecret, { identity, name: identity, ttl: '30m' });
  at.addGrant({ room: ROOM, roomJoin: true, canSubscribe: true, canPublish: false, canPublishData: true });
  return at.toJwt();
}

// Only the parts of a browser this uses, so the file needs no Playwright import
// (the guard in src/server/testBrowsersMuted.test.ts allows none outside tests/mute.mjs).
type Page = {
  goto(url: string): Promise<unknown>;
  evaluate<R, A>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R>;
  evaluate<R>(fn: () => R | Promise<R>): Promise<R>;
  on(event: 'pageerror', listener: (e: Error) => void): void;
};
type Browser = {
  newContext(o: { viewport: { width: number; height: number } }): Promise<{ newPage(): Promise<Page> }>;
  close(): Promise<void>;
};
const browser = (await launchMuted('chromium', { args: ['--autoplay-policy=no-user-gesture-required'] })) as Browser;
const pages = [];
for (let n = 1; n <= 4; n++) {
  const ctx = await browser.newContext({ viewport: { width: 660, height: 500 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error(`page ${n}:`, e.message));
  await page.goto(pageUrl);
  // Player 1 also subscribes to the game's sound, to show it arrives.
  await page.evaluate(([u, t, l]) => (window as any).start(u, t, l), [WS_URL, await token(`tester-${n}`), n === 1] as const);
  pages.push(page);
}
await sleep(3000);
for (const [i, p] of pages.entries()) console.error(`player ${i + 1}:`, JSON.stringify(await p.evaluate(() => (window as any).getStatus())));

const escape = () => execFileSync('xdotool', ['key', 'Escape'], { env: xenv });

// CPU while four players watch and send their (idle) buttons.
function cpuTicks(pid: number): number {
  try { const f = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' '); return Number(f[11]) + Number(f[12]); } catch { return 0; }
}
function pids(pattern: string): number[] {
  try { return execFileSync('pgrep', ['-f', pattern]).toString().trim().split('\n').map(Number).filter(Boolean); } catch { return []; }
}
const engineName = path.basename(process.env.OPENBOR_BIN ?? 'OpenBOR');
const groups: Record<string, number[]> = {
  engine: pids(`/${engineName}( |$)`),
  xvfb: pids(`^Xvfb ${DISPLAY}( |$)`),
  runner: pids('run-spike\\.ts'),
  livekit: pids('livekit-server'),
  browsers: pids('chrome-headless-shell|headless_shell'),
};
const before = Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.reduce((s, p) => s + cpuTicks(p), 0)]));
const t0 = Date.now();
await sleep(10_000);
const secs = (Date.now() - t0) / 1000;
const cpu = Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, Math.round(((v.reduce((s, p) => s + cpuTicks(p), 0) - before[k]) / 100 / secs) * 100)]));
console.error('CPU % (100 = one core) with four players watching:', JSON.stringify(cpu));

// Trials, round robin over the four players.
type Trial = { shown: number; callback: number; received: number | null };
const results: Record<number, Trial[]> = { 1: [], 2: [], 3: [], 4: [] };
const errors: string[] = [];
for (let t = 0; t < TRIALS; t++) {
  for (let n = 1; n <= 4; n++) {
    const page = pages[n - 1];
    const okMenu = await page.evaluate(() => (window as any).waitState('menu', 1500));
    // Escape on the menu quits the engine, so only press it in the log viewer.
    if (!okMenu) {
      if ((await page.evaluate(() => (window as any).getStatus())).state === 'log') escape();
      await page.evaluate(() => (window as any).waitState('menu', 1500));
    }
    await sleep(150 + Math.random() * 100);
    const r = await page.evaluate((b) => (window as any).trial(b), JUMP);
    if (r.error) errors.push(`P${n} trial ${t + 1}: ${r.error}`);
    else results[n].push(r);
    await sleep(150);
    if (!r.error) escape();
  }
}

// The docs' table rounds these to whole ms.
const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))];
  return { n: s.length, median: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1), min: +s[0].toFixed(1), max: +s[s.length - 1].toFixed(1) };
};
const out: Record<string, unknown> = { cpu, errors };
for (let n = 1; n <= 4; n++) {
  const r = results[n];
  if (!r.length) continue;
  out[`P${n}`] = { shown: stats(r.map((x) => x.shown)), received: r[0].received === null ? null : stats(r.map((x) => x.received as number)) };
}
const all = Object.values(results).flat();
if (all.length) out.all = { shown: stats(all.map((x) => x.shown)), received: all[0].received === null ? null : stats(all.map((x) => x.received as number)) };
console.log(JSON.stringify(out, null, 1));
if (process.env.RESULTS) fs.writeFileSync(process.env.RESULTS, JSON.stringify({ out, raw: results }, null, 1));
await browser.close();
server.close();
