// Test and screenshot browsers must not play sound on the host machine
// (tests/mute.mjs). This reads every script in tests/ and scripts/ and checks
// each Chromium and Firefox launch takes the mute settings, without starting
// a browser or playing anything.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MUTE_CHROMIUM_ARGS, MUTE_FIREFOX_PREFS } from '../../tests/mute.mjs';

const root = join(import.meta.dirname, '..', '..');
const scripts = ['tests', 'scripts'].flatMap((dir) =>
  readdirSync(join(root, dir)).filter((f) => /\.(mjs|js|ts)$/.test(f)).map((f) => join(dir, f)));

/** The text of each `<name>.launch(...)` call, up to its closing bracket. */
function launchCalls(source: string, name: string): string[] {
  const calls: string[] = [];
  for (let i = source.indexOf(`${name}.launch(`); i !== -1; i = source.indexOf(`${name}.launch(`, i + 1)) {
    let depth = 0, j = source.indexOf('(', i);
    for (; j < source.length; j++) {
      if (source[j] === '(') depth++;
      else if (source[j] === ')' && --depth === 0) break;
    }
    calls.push(source.slice(i, j + 1));
  }
  return calls;
}

test('the mute settings silence Chromium and Firefox output', () => {
  assert.deepEqual(MUTE_CHROMIUM_ARGS, ['--mute-audio']);
  assert.deepEqual(MUTE_FIREFOX_PREFS, { 'media.volume_scale': '0.0' });
});

test('every Chromium and Firefox launch in tests/ and scripts/ is muted', () => {
  let checked = 0;
  for (const file of scripts) {
    if (file === join('tests', 'mute.mjs')) continue;
    const source = readFileSync(join(root, file), 'utf8');
    for (const call of launchCalls(source, 'chromium')) {
      checked++;
      assert.match(call, /MUTE_CHROMIUM_ARGS/, `${file}: ${call.split('\n')[0]} is not muted`);
    }
    for (const call of launchCalls(source, 'firefox')) {
      checked++;
      assert.match(call, /MUTE_FIREFOX_PREFS/, `${file}: ${call.split('\n')[0]} is not muted`);
    }
    // tests/browser.mjs launches from a per-engine options table.
    if (/ENGINES\[engine\]\.launch\(/.test(source)) {
      checked++;
      assert.match(source, /chromium: \{(?:(?!firefox:)[\s\S])*?args: \[\.\.\.MUTE_CHROMIUM_ARGS/, `${file}: the Chromium options are not muted`);
      assert.match(source, /firefoxUserPrefs: \{\s*\.\.\.MUTE_FIREFOX_PREFS/, `${file}: the Firefox options are not muted`);
    }
  }
  assert.ok(checked >= 6, `expected at least 6 browser launches, found ${checked}`);
});
