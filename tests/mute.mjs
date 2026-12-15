// Test and screenshot browsers must never play sound on the machine running
// them: a room's beep, a game sound or a remote player's voice would come out
// of the host's real speakers. Every browser launch in tests/ and scripts/
// spreads these in (a unit test checks, src/server/testBrowsersMuted.test.ts).
// Muting only silences output: fake microphones and cameras, audio levels in
// WebRTC stats and Web Audio analysers keep working.
//
// WebKit (Playwright's Safari engine) has no mute switch, so its runs are not
// covered here; they only run in CI.

/** Chromium: silence all audio output. */
export const MUTE_CHROMIUM_ARGS = ['--mute-audio'];

/** Firefox: scale every audio output to zero. */
export const MUTE_FIREFOX_PREFS = { 'media.volume_scale': '0.0' };
