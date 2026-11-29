// Manual spike runner: npm run openbor:spike
// Starts Xvfb and an OpenBOR build on a virtual display, then reads one JSON
// per line from stdin, e.g. {"slot":1,"buttons":["attack"]}, and presses keys.
// Needs Xvfb and xdotool installed and a local engine build. Not used by the server.

import { spawn, execFile, type ChildProcess } from 'node:child_process';
import readline from 'node:readline';
import { spikeConfigFromEnv, xvfbCommand, engineCommand, keyCommand, type Command, type SpikeConfig } from './spike';
import { InputState, parsePlayerInput } from './keymap';

const loaded = spikeConfigFromEnv();
if (typeof loaded === 'string') {
  console.log(loaded);
  process.exit(loaded.startsWith('Set PLAYHALL') ? 0 : 1);
}

const cfg = loaded as SpikeConfig;

function start(command: Command): ChildProcess {
  const child = spawn(command.file, command.args, {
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
  execFile(command.file, command.args, { env: { ...process.env, ...command.env } }, (err) => {
    if (err) console.error(`xdotool: ${err.message}`);
  });
}

const xvfb = start(xvfbCommand(cfg));
// Give Xvfb a moment to open the display before the engine starts.
const engineDelayMs = 1000;
let engine: ChildProcess | null = null;
const timer = setTimeout(() => {
  engine = start(engineCommand(cfg));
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

function shutdown(): void {
  clearTimeout(timer);
  for (const slot of [1, 2, 3, 4] as const) {
    for (const change of state.releaseAll(slot)) sendKey(keyCommand(cfg.display, change.key, false));
  }
  engine?.kill();
  xvfb.kill();
}
process.on('SIGINT', () => {
  shutdown();
  // Give the key releases a moment to reach xdotool before exiting.
  setTimeout(() => process.exit(0), 300);
});
rl.on('close', () => {
  shutdown();
});
