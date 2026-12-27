// Browser check of a whole tournament (#193): a host sets one up, two accounts
// enter, the host starts it and settles the match, and the bracket shows the
// winner. Run against a running server with made-up data:
//   node tests/tournaments.mjs http://localhost:8450
// Fails on any page error. CHROMIUM=/path/to/chrome uses another Chromium.
import assert from 'node:assert/strict';
import { launchMuted } from './mute.mjs';

const base = (process.argv[2] ?? 'http://localhost:8450').replace(/\/$/, '');
const out = process.env.SHOTS_DIR;

async function register(username, displayName) {
  const res = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'tournament-test-pw', displayName }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`register: ${data.error}`);
  return data;
}

const id = Math.random().toString(36).slice(2, 7);
const one = await register(`to_a_${id}`, `Ada ${id}`);
const two = await register(`to_b_${id}`, `Ben ${id}`);

const browser = await launchMuted('chromium', process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const errors = [];
async function open(session, hash) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true });
  await ctx.addInitScript((s) => localStorage.setItem('playhall.session', JSON.stringify(s)), { token: session.token, user: session.user });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/${hash}`);
  return page;
}

try {
  const name = `Cup ${id}`;
  const host = await open(one, '#/tournaments');
  await host.getByPlaceholder('Sunday club night').fill(name);
  await host.getByRole('button', { name: 'Set it up' }).click();
  await host.getByRole('heading', { name }).waitFor();
  await host.getByRole('button', { name: 'Enter', exact: true }).click();
  await host.getByRole('heading', { name: 'Entries (1)' }).waitFor();

  const guest = await open(two, new URL(host.url()).hash);
  await guest.getByRole('button', { name: 'Enter', exact: true }).click();
  await guest.getByRole('heading', { name: 'Entries (2)' }).waitFor();

  await host.getByRole('heading', { name: 'Entries (2)' }).waitFor();
  await host.getByRole('button', { name: 'Close entries and start' }).click();
  const bracket = host.getByRole('region', { name: 'The bracket' });
  await bracket.waitFor();
  await host.getByRole('heading', { name: 'The final' }).waitFor();

  await host.getByRole('button', { name: `Ada ${id} wins` }).click();
  await host.getByText(`Ada ${id} won the tournament!`).waitFor();
  await bracket.locator('.tn-champion', { hasText: `Ada ${id}` }).waitFor();
  // The other entry sees the same result.
  await guest.getByText(`Ada ${id} won the tournament!`).waitFor();
  if (out) await host.screenshot({ path: `${out}/tournament-won.png`, fullPage: true });

  assert.deepEqual(errors, [], 'page errors');
  console.log('tournaments: ok');
} finally {
  await browser.close();
}
