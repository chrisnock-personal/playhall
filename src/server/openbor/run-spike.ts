// Manual spike runner: npm run openbor:spike
// Starts Xvfb and an OpenBOR build on a virtual display, then reads one JSON
// per line from stdin, e.g. {"slot":1,"buttons":["attack"]}, and presses keys.
// Before the engine starts it sets the four players' keys in the engine's
// saved settings (Saves/bor.cfg). With OPENBOR_STREAM=1 it also creates a
// null audio sink, plays the engine's sound into it, and starts the GStreamer
// capture of that sink's monitor (RTP on localhost). With OPENBOR_LIVEKIT=1 as
// well, it sends the picture and sound into a Playhall room's table channel
// instead, and also takes the seated players' buttons from there (publish.ts).
// Stops cleanly on SIGINT, SIGTERM, SIGHUP, stdin closing, an uncaught error,
// or the engine exiting. Needs Xvfb, xdotool, pactl (PulseAudio or PipeWire)
// with OPENBOR_STREAM=1, and a local engine build. Not used by the server.

import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import readline from 'node:readline';
import {
  spikeConfigFromEnv,
  xvfbCommand,
  engineCommand,
  keyCommand,
  childEnv,
  GAME_DIRS,
  SAVE_FILE,
  type Command,
  type SpikeConfig,
} from './spike';
import { InputState, parsePlayerInput, type PlayerInput, type PlayerSlot } from './keymap';
import { SeatInputLimiter } from './limit';
import { withBindings } from './config';
import { captureForSpike } from './stream';
import { NullSink } from './audio';
import { livekitEnabled, publishConfigFromEnv, type PublishConfig } from './publish';
import { GamePublisher } from './publisher';
import { Session, childStoppable, type ChildLike } from './session';

const loaded = spikeConfigFromEnv();
if (typeof loaded === 'string') {
  console.log(loaded);
  process.exit(loaded.startsWith('Set PLAYHALL') ? 0 : 1);
}

const cfg = loaded as SpikeConfig;
const streaming = process.env.OPENBOR_STREAM === '1';
// Sending into a room needs the sink and capture that OPENBOR_STREAM=1 sets up.
let publishing: PublishConfig | null = null;
if (livekitEnabled()) {
  const published = publishConfigFromEnv(cfg.display);
  if (typeof published === 'string' || !streaming) {
    console.log(typeof published === 'string' ? published : 'OPENBOR_LIVEKIT=1 needs OPENBOR_STREAM=1 too.');
    process.exit(1);
  }
  publishing = published;
}
// Give Xvfb a moment to open the display before the engine starts.
const ENGINE_DELAY_MS = 1000;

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

function sendKeyAsync(command: Command): Promise<void> {
  return new Promise((resolve) => {
    execFile(command.file, command.args, { env: childEnv(command) }, (err) => {
      if (err) console.error(`xdotool: ${err.message}`);
      resolve();
    });
  });
}

// Each key change is one xdotool process, so each seat has a budget of key
// changes (limit.ts): a client sending changes as fast as it can is slowed
// down, and its latest buttons still arrive.
const limiter = new SeatInputLimiter(new InputState(), (changes) => {
  for (const change of changes) void sendKeyAsync(keyCommand(cfg.display, change.key, change.down));
});

// Releases every held key first, so the key releases still have a display to reach.
async function releaseKeys(): Promise<void> {
  limiter.cancelAll();
  const releases = ([1, 2, 3, 4] as const).flatMap((slot) => limiter.release(slot));
  if (limiter.delayed) console.error(`Input: ${limiter.delayed} button update(s) waited for their seat's key budget.`);
  await Promise.all(releases.map((change) => sendKeyAsync(keyCommand(cfg.display, change.key, false))));
}

// Both inputs (stdin and the room) end up here.
function applyInput(input: PlayerInput): void {
  limiter.push(input);
}

function releaseSlot(slot: PlayerSlot): void {
  for (const change of limiter.release(slot)) void sendKeyAsync(keyCommand(cfg.display, change.key, false));
}

const session = new Session({ log: (line) => console.error(line), beforeStop: releaseKeys });

function describeExit(code: number | null, signal: NodeJS.Signals | null): string {
  return code !== null ? `exit code ${code}` : `signal ${signal}`;
}

// Says why, then stops everything and exits with an error code.
function fail(message: string): void {
  console.error(message);
  void session.stop().finally(() => process.exit(1));
}

// Starts a child and registers it so the session stops it. onError handles a
// failure to start (e.g. the binary is missing), not a crash later on.
function startChild(name: string, command: Command, onError: (err: Error) => void): ChildProcess {
  const child = spawn(command.file, command.args, {
    cwd: command.cwd,
    env: childEnv(command),
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  child.on('error', onError);
  session.add(childStoppable(name, child as ChildLike));
  return child;
}

async function main(): Promise<void> {
  try {
    prepareGameDir(cfg.gameDir);
  } catch (err) {
    fail((err as Error).message);
    return;
  }

  // The audio sink first: the engine plays into it and the capture reads it.
  // If it can't be made, audio capture is refused (no default-input fallback).
  let sink: NullSink | null = null;
  if (streaming) {
    const created = session.add(new NullSink(cfg.display));
    try {
      await created.load();
      sink = created;
    } catch (err) {
      console.error(
        `Audio capture refused: no audio sink (${(err as Error).message}). The engine stays silent and no capture starts.`,
      );
    }
    // A stop that began while the sink was loading missed it: remove it now.
    if (session.isStopping) {
      created.stopNow();
      return;
    }
  }

  const xvfb = startChild('Xvfb', xvfbCommand(cfg), (err) => fail(`Xvfb could not start: ${err.message}.`));
  xvfb.on('exit', (code, signal) => {
    if (!session.isStopping) fail(`Xvfb stopped on its own (${describeExit(code, signal)}).`);
  });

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
    applyInput(input);
  });
  rl.on('close', () => stopThen(0));

  await new Promise((resolve) => setTimeout(resolve, ENGINE_DELAY_MS));
  if (session.isStopping) return;

  const engine = startChild('OpenBOR', engineCommand(cfg, sink?.name), (err) =>
    fail(`OpenBOR could not start: ${err.message}.`),
  );
  engine.on('exit', (code, signal) => {
    if (session.isStopping) return;
    console.error(`OpenBOR exited (${describeExit(code, signal)}). Stopping the capture and Xvfb.`);
    stopThen(code ?? 1);
  });

  // SDL plays to the host's default sink and ignores PULSE_SINK, so keep the
  // engine's audio on this runner's sink until the sink is removed.
  if (sink && engine.pid !== undefined) {
    sink
      .routeProcess(
        engine.pid,
        (moved) => console.error(`Routed ${moved} OpenBOR audio stream(s) to the runner's sink.`),
        undefined,
        (message) => console.error(`Audio routing: a pactl call failed (${message}); trying again.`),
        {
          onRecovered: () => console.error('Audio routing: pactl is working again.'),
          // Routing matches the engine's own pid only. A launcher that forks the
          // real engine, or a game that is silent, shows up here as no stream.
          onNoStream: () =>
            console.error(
              "Audio routing: the engine has opened no sound stream yet. A silent game is fine; if it should have sound, the engine may be started through a wrapper that forks, and only the engine's own process is routed.",
            ),
        },
      )
      .catch((err: Error) => console.error(`Could not route the engine's audio to its sink: ${err.message}`));
  }

  if (streaming && sink && publishing) {
    const publisher = session.add(
      new GamePublisher({
        config: publishing,
        display: cfg.display,
        width: cfg.width,
        height: cfg.height,
        audioDevice: sink.monitor,
        onInput: applyInput,
        onLeave: releaseSlot,
        onFail: (reason) => {
          if (!session.isStopping) fail(`${reason} Stopping.`);
        },
        log: (line) => console.error(line),
      }),
    );
    await publisher.start().catch((err: Error) => {
      if (!session.isStopping) fail(`Could not send the game into the room: ${err.message}`);
    });
  } else if (streaming && sink) {
    startChild('Capture', captureForSpike(cfg, sink.monitor), (err) =>

      console.error(`Capture could not start: ${err.message}. The engine keeps running without a stream.`),
    );
  } else if (streaming) {
    console.error('Capture not started: there is no audio sink to capture.');
  }
}

function stopThen(exitCode: number): void {
  void session.stop().then(() => process.exit(exitCode));
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    // tsx relays a signal to the runner, so one Ctrl-C can arrive twice: log once.
    if (session.isStopping) return;
    console.error(`${signal}: stopping.`);
    stopThen(0);
  });
}
process.on('uncaughtException', (err) => fail(`Unexpected error: ${err.message}`));
process.on('unhandledRejection', (reason) =>
  fail(`Unexpected error: ${reason instanceof Error ? reason.message : String(reason)}`),
);
// Last resort on any exit, including process.exit() from fail(): kill what's still running.
process.on('exit', () => session.stopNow());

main().catch((err: unknown) => fail(`Unexpected error: ${err instanceof Error ? err.message : String(err)}`));
