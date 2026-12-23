// Test and screenshot browsers must never play sound on the machine running
// them: a room's beep, a game sound or a remote player's voice would come out
// of the host's real speakers. So every test and script starts its browser
// with launchMuted() or launchMutedProfile() below, and no other file may import Playwright or start a
// browser itself (src/server/testBrowsersMuted.test.ts checks every file).
// Muting only silences output: fake microphones and cameras, audio levels in
// WebRTC stats and Web Audio analysers keep working.
//
// Chromium and Firefox are muted by a flag and a preference, applied after the
// caller's own options so nothing passed in can undo them. Playwright filters
// its final arguments, ours included, through ignoreDefaultArgs, so the mute
// flag is taken out of that list too. WebKit (Playwright's
// Safari engine) has no mute switch, so it refuses to start unless it runs in
// GitHub Actions (no speakers there) or WEBKIT_NULL_SINK names an existing null sink, which
// then gets its sound from the moment each stream is created (PULSE_SINK).
import { execFileSync } from 'node:child_process';

/** Chromium: silence all audio output. */
export const MUTE_CHROMIUM_ARGS = ['--mute-audio'];

/** Firefox: scale every audio output to zero. */
export const MUTE_FIREFOX_PREFS = { 'media.volume_scale': '0.0' };

/** The engines launchMuted() starts. */
export const ENGINES = ['chromium', 'firefox', 'webkit'];

/** True when `pactl list short modules` output has a null sink called `sink`. */
export function isNullSink(modules, sink) {
  return modules.split('\n').some((line) => {
    const [, type, args = ''] = line.split('\t');
    return type === 'module-null-sink' && args.split(/\s+/).includes(`sink_name=${sink}`);
  });
}

function listModules() {
  try {
    return execFileSync('pactl', ['list', 'short', 'modules'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
}

/**
 * The options to launch `engine` with: the caller's options with the mute
 * applied last. Throws for WebKit outside CI unless WEBKIT_NULL_SINK names a
 * null sink. `env` and `modules` are for tests.
 */
export function mutedLaunchOptions(engine, options = {}, env = process.env, modules = listModules) {
  if (engine === 'chromium') {
    const muted = { ...options, args: [...(options.args ?? []), ...MUTE_CHROMIUM_ARGS] };
    // A list here removes matching arguments from ours as well. `true` only
    // drops Playwright's own defaults, so the mute flag stays.
    if (Array.isArray(options.ignoreDefaultArgs)) {
      muted.ignoreDefaultArgs = options.ignoreDefaultArgs.filter((arg) => !MUTE_CHROMIUM_ARGS.includes(arg));
    }
    return muted;
  }
  if (engine === 'firefox') return { ...options, firefoxUserPrefs: { ...options.firefoxUserPrefs, ...MUTE_FIREFOX_PREFS } };
  if (engine === 'webkit') {
    // CI alone is often set by hand, on a machine with speakers.
    if (env.CI && env.GITHUB_ACTIONS === 'true') return { ...options };
    const sink = env.WEBKIT_NULL_SINK;
    if (!sink) {
      throw new Error('WebKit has no mute switch, so it only runs in GitHub Actions (CI and GITHUB_ACTIONS=true). To run it here, create a null sink '
        + '(pactl load-module module-null-sink sink_name=playhall_test) and set WEBKIT_NULL_SINK=playhall_test.');
    }
    if (!isNullSink(modules(), sink)) {
      throw new Error(`WEBKIT_NULL_SINK=${sink} is not a null sink, so WebKit could play on real speakers: refusing to start.`);
    }
    return { ...options, env: { ...env, ...options.env, PULSE_SINK: sink } };
  }
  throw new Error(`Unknown browser ${engine}: use ${ENGINES.join(', ')}`);
}

/** Starts a muted browser. With launchMutedProfile(), the only browser launches in tests/ and scripts/. */
export async function launchMuted(engine, options = {}) {
  const launchOptions = mutedLaunchOptions(engine, options);
  const playwright = await import('playwright');
  return playwright[engine].launch(launchOptions);
}

/** Starts a muted browser on a profile folder, which keeps what a real browser
 *  keeps when it's closed and opened again. Returns its context. */
export async function launchMutedProfile(engine, dir, options = {}) {
  const launchOptions = mutedLaunchOptions(engine, options);
  const playwright = await import('playwright');
  return playwright[engine].launchPersistentContext(dir, launchOptions);
}
