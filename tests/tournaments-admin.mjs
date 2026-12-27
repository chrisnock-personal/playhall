// Browser checks for the pages the other browser tests skip: Tournaments,
// Replay and Platform settings (#193). Run against a running server:
//   node tests/tournaments-admin.mjs http://localhost:8450
// Optional:
//   ADMIN_USERNAME / ADMIN_PASSWORD  an admin account; the Platform settings
//                                    check is skipped without them.
//   REPLAY_GAME_ID                   a finished game's id; the replay check is
//                                    skipped without it.
// Fails on any page error. CHROMIUM=/path/to/chrome uses another Chromium.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchMutedProfile } from './mute.mjs';

const base = (process.argv[2] ?? 'http://localhost:8450').replace(/\/$/, '');
const out = process.env.SHOTS_DIR;
const errors = [];
const skipped = [];
const profile = await mkdtemp(join(tmpdir(), 'playhall-tadmin-'));
const ctx = await launchMutedProfile('chromium', profile, {
  ignoreHTTPSErrors: true, viewport: { width: 1100, height: 800 },
  ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
});

async function tab(path) {
  const p = await ctx.newPage();
  p.setDefaultTimeout(10_000);
  p.on('pageerror', (e) => errors.push(String(e)));
  await p.goto(base + path);
  await p.waitForSelector('.signin, .appbar');
  return p;
}

async function signIn(p, username, password) {
  await p.getByLabel('Username').fill(username);
  await p.getByLabel('Password').fill(password);
  await p.locator('.signin button.primary').click();
  await p.waitForSelector('.appbar');
}

try {
  // Tournaments: a host sets one up, then sees the entry list and start control.
  const id = Math.random().toString(36).slice(2, 7);
  const host = await tab('/#/tournaments');
  await host.getByRole('tab', { name: 'Create account' }).click();
  await host.getByLabel('Username').fill(`tn_${id}`);
  await host.getByLabel('Password').fill('tournament-test-pw');
  await host.locator('.signin button.primary').click();
  await host.waitForSelector('.appbar');
  await host.goto(`${base}/#/tournaments`);
  await host.getByRole('heading', { name: 'Tournaments', exact: true }).waitFor();
  await host.getByRole('heading', { name: 'Run a tournament' }).waitFor();
  const tournamentName = `Club night ${id}`;
  await host.getByPlaceholder('Sunday club night').fill(tournamentName);
  await host.getByRole('button', { name: 'Set it up' }).click();
  await host.getByRole('heading', { name: tournamentName }).waitFor();
  await host.getByRole('heading', { name: /^Entries \(/ }).waitFor();
  const startButton = host.getByRole('button', { name: 'Close entries and start' });
  assert.equal(await startButton.isDisabled(), true, 'cannot start with fewer than two entries');
  if (out) await host.screenshot({ path: `${out}/tournament.png` });

  // Platform settings: needs an admin account. All pages share this profile,
  // so the host's session would skip the sign-in form: sign the host out first.
  const adminUser = process.env.ADMIN_USERNAME;
  const adminPass = process.env.ADMIN_PASSWORD;
  if (adminUser && adminPass) {
    await host.evaluate(() => localStorage.clear());
    const admin = await tab('/#/admin');
    await signIn(admin, adminUser, adminPass);
    await admin.goto(`${base}/#/admin`);
    await admin.getByRole('heading', { name: 'Platform settings', exact: true }).waitFor();
    for (const name of ['Who can come in', 'Voice and video', 'New rooms', 'Games', 'Accounts', 'Rooms', 'Reports', 'Progression ladder']) {
      await admin.locator(`h2:has-text("${name}")`).first().waitFor();
    }
    if (out) await admin.screenshot({ path: `${out}/platform-settings.png` });
  } else {
    skipped.push('Platform settings (set ADMIN_USERNAME and ADMIN_PASSWORD)');
  }

  // Replay of a finished game.
  const gameId = process.env.REPLAY_GAME_ID;
  if (gameId) {
    const replay = await tab(`/#/replay/${gameId}`);
    await replay.getByRole('heading', { name: /replay$/ }).waitFor();
    await replay.getByRole('button', { name: 'Next', exact: true }).click();
    await replay.getByRole('button', { name: 'Last', exact: true }).click();
    assert.equal(await replay.getByRole('button', { name: 'Last', exact: true }).isDisabled(), true,
      'Last is disabled on the final move');
    if (out) await replay.screenshot({ path: `${out}/replay.png` });
  } else {
    skipped.push('Replay (set REPLAY_GAME_ID to a finished game)');
  }

  // Not covered here yet: the report dialog needs a second player in a room.
  skipped.push('Report dialog (needs a second player in a room)');

  assert.deepEqual(errors, [], 'page errors');
  console.log(`tournaments-admin: ok${skipped.length ? `; not run: ${skipped.join('; ')}` : ''}`);
} finally {
  await ctx.close();
  await rm(profile, { recursive: true, force: true });
}
