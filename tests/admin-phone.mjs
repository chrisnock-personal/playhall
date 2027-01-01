// Phone layout of the admin page (#/admin): the Accounts table becomes one labelled card per account at
// 480 px and below; the Reports "Show dealt with" checkbox sits by its label. Desktop keeps the table.
// The API is answered in the browser with made-up data, so no server is needed:
//   CHROMIUM=/path/to/chrome node tests/admin-phone.mjs http://127.0.0.1:5192
// (the API is mocked in the page, so no database is needed)
// Writes screenshots to SHOTS_DIR when set. Fails on any assertion or page error.
import assert from 'node:assert/strict';
import { launchMuted } from './mute.mjs';

const base = (process.argv[2] ?? 'http://127.0.0.1:5192').replace(/\/$/, '');
const shots = process.env.SHOTS_DIR;
const session = {
  token: 'sample-token', keep: true,
  user: { id: 'u1', username: 'sample-admin', name: 'Sample Admin', admin: true, guest: false },
};
const users = [
  { id: 'u1', username: 'sample-one', name: 'Sample One', createdAt: '2026-01-02T00:00:00Z', lastSeenAt: '2026-12-01T00:00:00Z', played: 12, progression: true, admin: false, envAdmin: false, suspended: null },
  { id: 'u2', username: 'sample-two', name: 'Sample Two', createdAt: '2026-02-10T00:00:00Z', lastSeenAt: '2026-12-02T00:00:00Z', played: 3, progression: false, admin: true, envAdmin: false, suspended: null },
];
const settings = {
  signupsAllowed: true, guestsAllowed: true, voiceVideoAllowed: false, transcriptsAllowed: false,
  whisperUrl: 'http://whisper:8090',
  roomDefaults: { moveSeconds: 30, watcherDelay: 0, ranked: false }, letterworksWordList: 'full',
  aiPlayers: { enabled: false, url: '', model: 'sample-model', seconds: 15 },
  progression: { tiers: [] },
};
// Keyed by path (query string excluded). Anything else gets an empty object.
const fixtures = {
  '/auth/me': { user: session.user },
  '/admin': { settings, tls: null, media: { configured: false, url: null }, envAdmins: [] },
  '/admin/users': { users },
  '/admin/rooms': { rooms: [] },
  '/admin/reports': { reports: [], open: 0 },
  '/admin/reports/count': { open: 0 },
  '/games': { games: [] },
  '/tournaments': { tournaments: [] },
};

const browser = await launchMuted('chromium', process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const errors = [];

async function openAdmin(width) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  await ctx.addInitScript((s) => localStorage.setItem('playhall.session', JSON.stringify(s)), session);
  await ctx.route('**/api/**', (rt) => {
    const req = rt.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api/, '');
    if (req.method() === 'PUT' && path === '/admin/settings') {
      const patch = req.postDataJSON();
      return rt.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ settings: { ...settings, ...patch } }) });
    }
    const body = fixtures[path] ?? {};
    rt.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
    const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${width}: ${e.message}`));
  await page.goto(`${base}/#/admin`, { waitUntil: 'load' });
  await page.waitForSelector('.admin-cards tbody tr', { timeout: 15000 }).catch(async (e) => {
    console.error(`${width}px page errors: ${errors.join(' | ')}\n${width}px page text:\n${(await page.innerText('body')).slice(0, 800)}`);
    throw e;
  });
  await page.waitForTimeout(300);
  return { ctx, page };
}

// Phone: each account is a card, labels from the header row, nothing cut off, no sideways scroll.
for (const width of [360, 390]) {
  const { ctx, page } = await openAdmin(width);
  const r = await page.evaluate(() => {
    const table = document.querySelector('.admin-cards');
    const cards = [...table.querySelectorAll('tbody tr')];
    const vw = document.documentElement.clientWidth;
    const outside = [...table.querySelectorAll('button, input, a')].filter((el) => {
      const b = el.getBoundingClientRect();
      return b.right > vw || b.left < 0;
    }).map((el) => el.textContent.trim() || el.getAttribute('aria-label') || el.tagName);
    return {
      theadDisplay: getComputedStyle(table.querySelector('thead')).display,
      cardDisplay: getComputedStyle(cards[0]).display,
      cards: cards.length,
      firstLabel: getComputedStyle(cards[0].children[0], '::before').content,
      overflowX: document.documentElement.scrollWidth - vw,
      outside,
      buttons: [...table.querySelectorAll('button')].map((b) => b.textContent.trim()),
    };
  });
  assert.equal(r.theadDisplay, 'none', `${width}: header row hidden`);
  assert.equal(r.cardDisplay, 'block', `${width}: each account is a block card`);
  assert.equal(r.cards, users.length, `${width}: one card per account`);
  assert.equal(r.firstLabel, '"Name"', `${width}: first field labelled`);
  assert.equal(r.overflowX, 0, `${width}: no sideways scroll`);
  assert.deepEqual(r.outside, [], `${width}: nothing cut off at the edge`);
  assert.ok(r.buttons.length >= 1, `${width}: buttons present in the cards`);
  if (shots) await page.screenshot({ path: `${shots}/admin-accounts-${width}.png`, fullPage: true });
  await ctx.close();
}

// Phone: "Show dealt with" checkbox and its text sit on one line.
{
  const { ctx, page } = await openAdmin(390);
  const pos = await page.evaluate(() => {
    const label = [...document.querySelectorAll('label')].find((l) => l.textContent.includes('Show dealt with'));
    const box = label.querySelector('input').getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(label);
    const t = text.getBoundingClientRect();
    return { boxMid: box.top + box.height / 2, textMid: t.top + t.height / 2 };
  });
  assert.ok(Math.abs(pos.boxMid - pos.textMid) < 6, `checkbox level with its text (${pos.boxMid} vs ${pos.textMid})`);
  if (shots) await page.screenshot({ path: `${shots}/admin-reports-390.png`, fullPage: true });
  await ctx.close();
}

// Desktop: the table stays a table.
{
  const { ctx, page } = await openAdmin(1100);
  const r = await page.evaluate(() => {
    const table = document.querySelector('.admin-cards');
    return {
      thead: getComputedStyle(table.querySelector('thead')).display,
      row: getComputedStyle(table.querySelector('tbody tr')).display,
    };
  });
  assert.notEqual(r.thead, 'none', 'desktop: header row shown');
  assert.equal(r.row, 'table-row', 'desktop: rows stay table rows');
  const whisperInput = page.getByLabel('Transcription server (Whisper)');
  assert.equal(await whisperInput.inputValue(), 'http://whisper:8090');
  await whisperInput.fill('http://whisper:8091');
  await page.getByRole('button', { name: 'Save transcription server' }).click();
  await page.getByText('Saved').waitFor({ timeout: 5000 });
  if (shots) await page.screenshot({ path: `${shots}/admin-accounts-1100.png`, fullPage: true });
  await ctx.close();
}

await browser.close();
assert.deepEqual(errors, [], 'no page errors');
console.log('admin phone layout: 360, 390 and desktop checks passed');
