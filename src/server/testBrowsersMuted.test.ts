// Test and screenshot browsers must not play sound on the host machine
// (tests/mute.mjs). Every browser starts through launchMuted() or
// launchMutedProfile() there. This
// checks the mute it applies, then reads every script in the repo and fails
// if any other file imports Playwright or starts a browser, without starting
// a browser or playing anything. It reads the text, so it does not catch a
// module name built at runtime, or a browser program started directly with
// spawn or exec.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { MUTE_CHROMIUM_ARGS, MUTE_FIREFOX_PREFS, isNullSink, launchMuted, launchMutedProfile, mutedLaunchOptions } from '../../tests/mute.mjs';

const root = join(import.meta.dirname, '..', '..');
const LAUNCHER = join('tests', 'mute.mjs');
const SELF = relative(root, import.meta.filename);
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', 'test-results', 'playwright-report']);
const SCRIPT = /\.(?:[cm]?[jt]s|[jt]sx)$/;

/** Every JS/TS file in the repo, at any depth, as a path from the root. */
function scripts(dir = root): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return SKIP_DIRS.has(e.name) ? [] : scripts(join(dir, e.name));
    return SCRIPT.test(e.name) ? [relative(root, join(dir, e.name))] : [];
  });
}

// Built from parts so this file doesn't match itself.
const q = `['"\`]`;
const PLAYWRIGHT_MODULE = new RegExp(`${q}(?:@playwright/[\\w-]+|playwright(?:-core|-chromium|-firefox|-webkit)?)(?:/[^'"\`]*)?${q}`);
const BROWSER_START = [
  /\.\s*launch\s*\(/, // chromium.launch(, c.launch(, pw['chromium'].launch(
  /\blaunchPersistentContext\b/,
  /\blaunchServer\b/,
  /\bconnectOverCDP\b/,
  /\b(?:chromium|firefox|webkit)\s*\.\s*connect\b/,
  /\[\s*['"`](?:chromium|firefox|webkit)['"`]\s*\]/, // pw['chromium']
  /\b_electron\b|\b_android\b/,
];

test('the mute settings silence Chromium and Firefox output', () => {
  assert.deepEqual(MUTE_CHROMIUM_ARGS, ['--mute-audio']);
  assert.deepEqual(MUTE_FIREFOX_PREFS, { 'media.volume_scale': '0.0' });
});

test('launchMuted applies the mute after the caller’s options', () => {
  const chromium = mutedLaunchOptions('chromium', { args: ['--use-fake-device-for-media-stream'], executablePath: '/x' });
  assert.deepEqual(chromium.args, ['--use-fake-device-for-media-stream', '--mute-audio']);
  assert.equal(chromium.executablePath, '/x');
  assert.deepEqual(mutedLaunchOptions('chromium').args, ['--mute-audio']);

  // A caller can't turn Firefox's volume back up.
  const firefox = mutedLaunchOptions('firefox', { firefoxUserPrefs: { 'media.volume_scale': '1.0', 'media.navigator.streams.fake': true } });
  assert.deepEqual(firefox.firefoxUserPrefs, { 'media.volume_scale': '0.0', 'media.navigator.streams.fake': true });
  assert.deepEqual(mutedLaunchOptions('firefox').firefoxUserPrefs, { 'media.volume_scale': '0.0' });

  assert.throws(() => mutedLaunchOptions('opera'), /Unknown browser opera/);
});

test('ignoreDefaultArgs can’t take the Chromium mute flag out', () => {
  const ignore = ['--mute-audio', '--hide-scrollbars'];
  const listed = mutedLaunchOptions('chromium', { ignoreDefaultArgs: ignore });
  assert.deepEqual(listed.ignoreDefaultArgs, ['--hide-scrollbars']);
  assert.deepEqual(listed.args, ['--mute-audio']);
  assert.deepEqual(ignore, ['--mute-audio', '--hide-scrollbars'], 'the caller’s list is not changed');
  assert.equal(mutedLaunchOptions('chromium', { ignoreDefaultArgs: true }).ignoreDefaultArgs, true);
  assert.ok(!('ignoreDefaultArgs' in mutedLaunchOptions('chromium')));
});

test('Playwright really passes the mute flag to Chromium, whatever is in ignoreDefaultArgs', async () => {
  // A stand-in browser that writes down its arguments and exits, so nothing plays.
  const dir = mkdtempSync(join(tmpdir(), 'mute-argv-'));
  try {
    const executablePath = join(dir, 'browser');
    const argv = join(dir, 'argv');
    writeFileSync(executablePath, `#!/bin/sh\nprintf '%s\\n' "$@" > '${argv}'\nexit 1\n`, { mode: 0o755 });
    for (const ignoreDefaultArgs of [undefined, true, ['--mute-audio'], ['--mute-audio', '--hide-scrollbars']]) {
      rmSync(argv, { force: true });
      await assert.rejects(launchMuted('chromium', { executablePath, ignoreDefaultArgs }));
      const args = readFileSync(argv, 'utf8').split('\n');
      assert.ok(args.includes('--mute-audio'), `not muted with ignoreDefaultArgs: ${JSON.stringify(ignoreDefaultArgs)}`);
      rmSync(argv, { force: true });
      await assert.rejects(launchMutedProfile('chromium', join(dir, 'profile'), { executablePath, ignoreDefaultArgs }));
      assert.ok(readFileSync(argv, 'utf8').split('\n').includes('--mute-audio'), `profile not muted with ignoreDefaultArgs: ${JSON.stringify(ignoreDefaultArgs)}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('WebKit refuses to start outside CI unless it is on a null sink', () => {
  const modules = '536870913\tmodule-null-sink\tsink_name=playhall_test sink_properties="device.description=Test"\n'
    + '536870914\tmodule-loopback\tsink_name=speakers_loop';
  const noPactl = () => assert.fail('pactl is not read in CI');

  assert.deepEqual(mutedLaunchOptions('webkit', {}, { CI: 'true', GITHUB_ACTIONS: 'true' }, noPactl), {});
  // CI or GITHUB_ACTIONS alone is not enough.
  assert.throws(() => mutedLaunchOptions('webkit', {}, { CI: '1' }, () => modules), /only runs in GitHub Actions/);
  assert.throws(() => mutedLaunchOptions('webkit', {}, { GITHUB_ACTIONS: 'true' }, () => modules), /only runs in GitHub Actions/);
  assert.throws(() => mutedLaunchOptions('webkit', {}, {}, () => modules), /only runs in GitHub Actions/);
  assert.throws(() => mutedLaunchOptions('webkit', {}, { WEBKIT_NULL_SINK: 'speakers_loop' }, () => modules), /not a null sink/);
  assert.throws(() => mutedLaunchOptions('webkit', {}, { WEBKIT_NULL_SINK: 'playhall' }, () => modules), /not a null sink/);
  assert.throws(() => mutedLaunchOptions('webkit', {}, { WEBKIT_NULL_SINK: 'playhall_test' }, () => ''), /not a null sink/);

  // On a null sink, its sound goes there from the start, and the caller's env is kept.
  const ok = mutedLaunchOptions('webkit', { env: { A: '1', PULSE_SINK: 'speakers' } }, { WEBKIT_NULL_SINK: 'playhall_test', HOME: '/h' }, () => modules);
  assert.equal(ok.env.PULSE_SINK, 'playhall_test');
  assert.equal(ok.env.A, '1');
  assert.equal(ok.env.HOME, '/h');
});

test('isNullSink matches the sink name exactly', () => {
  const modules = '1\tmodule-null-sink\tsink_name=playhall_openbor_99 sink_properties="x"';
  assert.ok(isNullSink(modules, 'playhall_openbor_99'));
  assert.ok(!isNullSink(modules, 'playhall_openbor_9'));
  assert.ok(!isNullSink('', 'playhall_openbor_99'));
});

test('the launcher has the only browser launches, and they pass the muted options', () => {
  const source = readFileSync(join(root, LAUNCHER), 'utf8');
  const launches = source.match(/\.\s*launch\s*\(/g) ?? [];
  assert.equal(launches.length, 1, 'tests/mute.mjs should launch in one place only');
  assert.equal((source.match(/\.\s*launchPersistentContext\s*\(/g) ?? []).length, 1, 'and on a profile in one place only');
  assert.equal((source.match(/const launchOptions = mutedLaunchOptions\(engine, options\);/g) ?? []).length, 2);
  assert.match(source, /return playwright\[engine\]\.launchPersistentContext\(dir, launchOptions\);/);
  assert.match(source, /return playwright\[engine\]\.launch\(launchOptions\);/);
  for (const pattern of BROWSER_START.slice(2, 5)) assert.doesNotMatch(source, pattern);
});

test('no other file imports Playwright or starts a browser', () => {
  const files = scripts();
  assert.ok(files.includes(join('tests', 'browser.mjs')), 'the scan should reach tests/');
  assert.ok(files.includes(join('scripts', 'screenshots.mjs')), 'the scan should reach scripts/');
  const problems: string[] = [];
  for (const file of files) {
    if (file === LAUNCHER || file === SELF) continue;
    const lines = readFileSync(join(root, file), 'utf8').split('\n');
    lines.forEach((line, i) => {
      const where = `${file.split(sep).join('/')}:${i + 1}`;
      if (PLAYWRIGHT_MODULE.test(line)) problems.push(`${where} imports Playwright; start browsers with launchMuted() from tests/mute.mjs`);
      for (const pattern of BROWSER_START) {
        if (pattern.test(line)) problems.push(`${where} starts a browser (${pattern.source}); use launchMuted() from tests/mute.mjs`);
      }
    });
  }
  assert.deepEqual(problems, []);
});

test('the scan catches the launches the old check missed', () => {
  const caught = (line: string) => PLAYWRIGHT_MODULE.test(line) || BROWSER_START.some((p) => p.test(line));
  for (const line of [
    "import { chromium as c } from 'playwright';",
    "const pw = require('playwright-core');",
    'const { webkit } = await import("@playwright/test");',
    "import x from 'playwright/lib/x';",
    'await c.launch({ args: [/* MUTE_CHROMIUM_ARGS */] });',
    "await pw['chromium'].launch();",
    'await chromium.launchPersistentContext(dir, {});',
    'const server = await firefox.launchServer();',
    'await chromium.connectOverCDP(url);',
    'await webkit.connect(ws);',
    'await browserType . launch ( opts );',
  ]) assert.ok(caught(line), `not caught: ${line}`);
  for (const line of [
    "import { launchMuted } from './mute.mjs';",
    "const b = await launchMuted('chromium', { args: ['--use-fake-ui-for-media-stream'] });",
    '// npx playwright install chromium',
    'await room.connect(url, token);',
  ]) assert.ok(!caught(line), `wrongly caught: ${line}`);
});
