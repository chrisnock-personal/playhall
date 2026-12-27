// Browser test against a running server (#198):
//   node tests/wordboxes.mjs http://localhost:8450 [chromium|firefox|webkit]
//
// The host types in each "your own words" box in Room rules, leaves it, and
// reloads: what comes back from the server is what was typed. Covers Clue
// Words, What Am I? and Fill the Blank. Made-up sample data only.
import { ENGINES, launchMuted } from './mute.mjs';
import assert from 'node:assert/strict';

const base = (process.argv[2] ?? 'http://localhost:8450').replace(/\/$/, '');
const engine = (process.argv[3] ?? process.env.BROWSER ?? 'chromium').toLowerCase();
if (!ENGINES.includes(engine)) throw new Error(`Unknown browser ${engine}: use chromium, firefox or webkit`);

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

const CASES = [
  { gameId: 'cluewords', boxes: [['Your own words (optional)', ['apple', 'banana']]] },
  { gameId: 'whatami', boxes: [['Your own words (optional)', ['apple', 'banana']]] },
  {
    gameId: 'filltheblank',
    boxes: [
      ['Your own question cards (optional)', ['My sample ___ is here', 'Another ___ sample']],
      ['Your own answer cards (optional)', ['a sample duck', 'a paper boat']],
    ],
  },
];

const id = Math.random().toString(36).slice(2, 7);
const host = await api('/auth/register', { username: `wb_${id}`, password: 'browser-test-pw', displayName: 'Sam' });
const browser = await launchMuted(engine);
console.log(`browser: ${engine} ${browser.version()}`);
const errors = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true });
  await ctx.addInitScript((s) => localStorage.setItem('playhall.session', JSON.stringify(s)), { token: host.token, user: host.user });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));

  for (const { gameId, boxes } of CASES) {
    const { room } = await api('/rooms', { name: `Word boxes ${gameId}`, gameId, listed: false }, host.token);
    const openRules = async () => {
      await page.click('button:has-text("Room rules")');
      await page.waitForSelector('dialog[open]');
    };
    const box = (label) => page.locator('dialog label.field', { hasText: label }).locator('textarea');

    await page.goto(`${base}/#/r/${room.code}`);
    await openRules();
    for (const [label, lines] of boxes) {
      await box(label).click();
      // Key by key, with a pause after each line, so anything sent mid-typing would come back and show.
      for (const [i, line] of lines.entries()) {
        if (i) await box(label).press('Enter');
        await box(label).pressSequentially(line, { delay: 20 });
        await page.waitForTimeout(300);
      }
      assert.equal(await box(label).inputValue(), lines.join('\n'), `${gameId}: the box keeps what was typed`);
      await box(label).press('Tab'); // leave the box: now it is sent
    }
    await page.waitForTimeout(1000);

    await page.reload();
    await openRules();
    for (const [label, lines] of boxes) {
      const stored = await box(label).inputValue();
      assert.equal(stored.toLowerCase(), lines.join('\n').toLowerCase(), `${gameId}: the server has the typed words`);
    }
    console.log(`ok ${gameId}: typed words sent on leaving the box`);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
