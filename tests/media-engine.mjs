// The browser engine for the voice, video and camera-table tests, with a fake
// microphone and camera allowed without asking. The engine is the second
// argument or BROWSER (default chromium):
//   node tests/voice.mjs https://localhost:8450 webkit
// Chromium fakes them by flags (a beep and a test pattern); WebKit (Safari's
// engine) has mock devices once the context is granted the camera and
// microphone (#10). Not Firefox yet: Playwright's Firefox stays on "Joining…"
// against a local LiveKit, so its media path is untested here.
import { chromium, webkit } from 'playwright';

export const engine = process.argv[3] ?? process.env.BROWSER ?? 'chromium';

/**
 * Launches the engine with fake media. Returns the browser, and the options
 * every context needs on top of its own (spread them into newContext).
 * extraChromiumArgs: more flags for Chromium only (say, a fake audio file).
 */
export async function launchWithFakeMedia(extraChromiumArgs = []) {
  if (engine === 'chromium') {
    const browser = await chromium.launch({
      ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', ...extraChromiumArgs],
    });
    return { browser, contextOptions: {} };
  }
  if (engine === 'webkit') {
    const browser = await webkit.launch();
    return { browser, contextOptions: { permissions: ['camera', 'microphone'] } };
  }
  throw new Error(`Unknown browser ${engine}: use chromium or webkit`);
}
