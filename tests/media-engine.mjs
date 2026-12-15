// The browser engine for the voice, video and camera-table tests, with a fake
// microphone and camera allowed without asking. The engine is the second
// argument or BROWSER (default chromium):
//   node tests/voice.mjs https://localhost:8450 webkit
// Chromium fakes them by flags (a beep and a test pattern), Firefox by
// preferences, and WebKit (Safari's engine) has mock devices once the context
// is granted the camera and microphone (#10).
// Firefox needs LiveKit to give a real network address (LIVEKIT_NODE_IP), not
// 127.0.0.1: it never offers a loopback address of its own, so it can't pair
// with one and the call fails to connect (#158). Chromium and WebKit don't mind.
import { launchMuted } from './mute.mjs';

export const engine = process.argv[3] ?? process.env.BROWSER ?? 'chromium';

/**
 * Launches the engine with fake media. Returns the browser, and the options
 * every context needs on top of its own (spread them into newContext).
 * extraChromiumArgs: more flags for Chromium only (say, a fake audio file).
 */
export async function launchWithFakeMedia(extraChromiumArgs = []) {
  if (engine === 'chromium') {
    const browser = await launchMuted('chromium', {
      ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', ...extraChromiumArgs],
    });
    return { browser, contextOptions: {} };
  }
  if (engine === 'webkit') {
    // No mute switch: launchMuted() refuses outside CI unless WEBKIT_NULL_SINK
    // names a null sink.
    const browser = await launchMuted('webkit');
    return { browser, contextOptions: { permissions: ['camera', 'microphone'] } };
  }
  if (engine === 'firefox') {
    // A fake microphone and camera without asking, and sound and video may
    // play at once, also in a window that isn't in front (each test person
    // has their own window, and only one is in front at a time).
    const browser = await launchMuted('firefox', { firefoxUserPrefs: {
      'media.navigator.streams.fake': true,
      'media.navigator.permission.disabled': true,
      'media.autoplay.default': 0,
      'media.block-autoplay-until-in-foreground': false,
    } });
    return { browser, contextOptions: {} };
  }
  throw new Error(`Unknown browser ${engine}: use chromium, firefox or webkit`);
}
