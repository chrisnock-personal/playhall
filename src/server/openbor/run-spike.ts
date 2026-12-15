// Manual spike runner: npm run openbor:spike
// Starts Xvfb and an OpenBOR build on a virtual display, then reads one JSON
// per line from stdin, e.g. {"slot":1,"buttons":["attack"]}, and presses keys.
// Before the engine starts it sets the four players' keys in the engine's
// saved settings (Saves/bor.cfg). With OPENBOR_STREAM=1 it also starts the
// GStreamer capture (RTP on localhost; not yet published to LiveKit).
// Needs Xvfb, xdotool and a local engine build. Not used by the server.

import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import readline from 'node:readline';
import {
  spikeConfigFromEnv,
  xvfbCommand,
  engineCommand,
  keyCommand,
  GAME_DIRS,
  SAVE_FILE,
  type Command,
  type SpikeConfig,
} from './spike';
import { InputState, parsePlayerInput } from './keymap';
import { withBindings } from './config';
import { captureForSpike } from './stream';

const loaded = spikeConfigFromEnv();
if (typeof loaded === 'string') {
  console.log(loaded);
  process.exit(loaded.startsWith('Set PLAYHALL') ? 0 : 1);
}

const cfg = loaded as SpikeConfig;

// Creates the engine's folders and writes our key bindings into its saved
// settings, which the engine reads when it starts.
function prepareGameDir(dir: string): void {
  for (const sub of GAME_DIRS) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  const savePath = path.join(dir, SAVE_FILE);
  if (!fs.existsSync(savePath)) {
    throw new Error(
      `No ${savePath} yet. Run the engine once in that folder so it creates the file, then run the spike again.`,
    );
  }
  fs.writeFileSync(savePath, withBindings(fs.readFileSync(savePath)));
}

try {
  prepareGameDir(cfg.gameDir);
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

function start(command: Command): ChildProcess {
  const child = spawn(command.file, command.args, {
    cwd: command.cwd,
    env: { ...process.env, ...command.env },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  child.on('error', (err) => {
    console.error(`${command.file} failed to start: ${err.message}`);
    process.exitCode = 1;
  });
  return child;
}

function sendKey(command: Command): void {
  void sendKeyAsync(command);
}

function sendKeyAsync(command: Command): Promise<void> {
  return new Promise((resolve) => {
    execFile(command.file, command.args, { env: { ...process.env, ...command.env } }, (err) => {
      if (err) console.error(`xdotool: ${err.message}`);
      resolve();
    });
  });
}

const xvfb = start(xvfbCommand(cfg));
// Give Xvfb a moment to open the display before the engine starts.
const engineDelayMs = 1000;
let engine: ChildProcess | null = null;
let capture: ChildProcess | null = null;
const timer = setTimeout(() => {
  engine = start(engineCommand(cfg));
  if (process.env.OPENBOR_STREAM === '1') capture = start(captureForSpike(cfg));
}, engineDelayMs);

const state = new InputState();
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    console.error('Not JSON; ignored.');
    return;
  }
  const input = parsePlayerInput(parsed);
  if (!input) {
    console.error('Bad input (slot 1-4, known buttons only); ignored.');
    return;
  }
  for (const change of state.apply(input)) {
    sendKey(keyCommand(cfg.display, change.key, change.down));
  }
});

let stopping: Promise<void> | null = null;
// Releases every held key first, and only then stops the engine and Xvfb, so
// the key releases still have a display to reach.
function shutdown(): Promise<void> {
  stopping ??= (async () => {
    clearTimeout(timer);
    const releases = ([1, 2, 3, 4] as const).flatMap((slot) => state.releaseAll(slot));
    await Promise.all(releases.map((change) => sendKeyAsync(keyCommand(cfg.display, change.key, false))));
    engine?.kill();
    capture?.kill();
    xvfb.kill();
  })();
  return stopping;
}
process.on('SIGINT', () => {
  void shutdown().then(() => process.exit(0));
});
rl.on('close', () => {
  void shutdown().then(() => process.exit(0));
});
