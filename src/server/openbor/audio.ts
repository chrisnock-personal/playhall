// OpenBOR spike (phase 3, #7): the game's sound. Each runner gets its own null
// sink (a PulseAudio sink that goes nowhere). The engine plays into it, and the
// capture reads the sink's monitor, which carries exactly what the engine plays.
// Nothing here reads the default input (usually the microphone).
//
// The pactl commands are argument lists (no shell). NullSink runs them and
// removes the sink when it stops.

import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import type { Command } from './spike';
import type { Stoppable } from './session';

const execFileAsync = promisify(execFile);
export const PACTL_TIMEOUT_MS = 5000;
const ROUTE_INTERVAL_MS = 250;
// The engine opens its stream shortly after it starts, and until it is moved its
// sound plays on the host's default sink. So the first moments are watched
// closely, then the steady rate takes over.
const ROUTE_STARTUP_MS = 2000;
const ROUTE_STARTUP_INTERVAL_MS = 50;
// With no stream from the engine after this long, say so once (see routeProcess).
const ROUTE_SILENT_NOTICE_MS = 10_000;

const DISPLAY = /^:\d+$/;
const MODULE_ID = /^\d+$/;
// The sink's properties carry the pid of the runner that loaded it.
const OWNER_TAG = 'playhall.owner_pid';
const OWNER = new RegExp(`${OWNER_TAG}=(\\d+)`);

// Runs one pactl command and returns its stdout. Tests pass a fake in its place.
export type PactlRun = (args: string[]) => Promise<string>;
const runPactl: PactlRun = async (args) => {
  const { stdout } = await execFileAsync('pactl', args, { timeout: PACTL_TIMEOUT_MS });
  return stdout;
};

// One sink per runner, named after its X display so two runners never share one.
export function sinkNameFor(display: string): string {
  if (!DISPLAY.test(display)) throw new Error(`The display must look like :99, not "${display}".`);
  return `playhall_openbor_${display.slice(1)}`;
}

// A null sink's monitor is the source that replays what is played into the sink.
export function monitorOf(sink: string): string {
  return `${sink}.monitor`;
}

export function loadSinkCommand(sink: string, ownerPid: number): Command {
  return {
    file: 'pactl',
    args: [
      'load-module',
      'module-null-sink',
      `sink_name=${sink}`,
      `sink_properties="device.description=Playhall-OpenBOR ${OWNER_TAG}=${ownerPid}"`,
    ],
  };
}

export function unloadSinkCommand(moduleId: string): Command {
  if (!MODULE_ID.test(moduleId)) throw new Error(`A module number must be digits, not "${moduleId}".`);
  return { file: 'pactl', args: ['unload-module', moduleId] };
}

// `pactl load-module` prints the new module's number and nothing else.
export function parseModuleId(stdout: string): string {
  const id = stdout.trim();
  if (!MODULE_ID.test(id)) throw new Error(`pactl did not return a module number: "${id}".`);
  return id;
}

// Looks for a monitor name in `pactl list short sources` output (tab-separated,
// the name in the second column).
export function hasSource(listing: string, name: string): boolean {
  return listing.split('\n').some((line) => line.split('\t')[1] === name);
}

// One playing stream, from `pactl list sink-inputs` (the long form).
export interface SinkInput {
  index: string;
  sink: string; // the sink's index
  pid: string; // the process that opened the stream
}

export function parseSinkInputs(listing: string): SinkInput[] {
  const inputs: SinkInput[] = [];
  let current: SinkInput | null = null;
  for (const line of listing.split('\n')) {
    const start = /^Sink Input #(\d+)/.exec(line);
    if (start) {
      current = { index: start[1], sink: '', pid: '' };
      inputs.push(current);
      continue;
    }
    if (!current) continue;
    const sink = /^\s+Sink: (\d+)/.exec(line);
    if (sink) current.sink = sink[1];
    const pid = /application\.process\.id = "(\d+)"/.exec(line);
    if (pid) current.pid = pid[1];
  }
  return inputs;
}

export interface SinkModule {
  id: string;
  ownerPid: number | null; // null when the module was loaded without an owner tag
}

// Null-sink modules loaded under this sink's name, each with the pid of the runner
// that loaded it. Two sinks with one name make routing pick the wrong one.
export function sinkModules(listing: string, sink: string): SinkModule[] {
  const found: SinkModule[] = [];
  for (const line of listing.split('\n')) {
    const [id = '', type = '', args = ''] = line.split('\t');
    if (type !== 'module-null-sink' || !MODULE_ID.test(id)) continue;
    if (!args.split(' ').includes(`sink_name=${sink}`)) continue;
    const owner = OWNER.exec(args);
    found.push({ id, ownerPid: owner ? Number(owner[1]) : null });
  }
  return found;
}

// The app name that one runner's engine announces to the sound server. The
// server's stream-restore remembers a stream's sink by app name, so with one name
// shared by every runner, an engine could start straight onto another runner's
// sink. One name per display keeps each runner's memory its own.
export function appNameFor(sink: string): string {
  return sink.replace(/_/g, '-');
}

// One sink in the long `pactl list sinks` form, with the module that loaded it.
// (The short form names a driver, not the module, on PipeWire.)
export interface SinkEntry {
  index: string;
  name: string;
  ownerModule: string; // '' when the sound server does not say
}

export function parseSinks(listing: string): SinkEntry[] {
  const sinks: SinkEntry[] = [];
  let current: SinkEntry | null = null;
  for (const line of listing.split('\n')) {
    const start = /^Sink #(\d+)/.exec(line);
    if (start) {
      current = { index: start[1], name: '', ownerModule: '' };
      sinks.push(current);
      continue;
    }
    if (!current) continue;
    const name = /^\s+Name: (\S+)/.exec(line);
    if (name) current.name = name[1];
    const owner = /^\s+Owner Module: (\d+)/.exec(line);
    if (owner) current.ownerModule = owner[1];
  }
  return sinks;
}

// How long to wait before the next routing pass: quick at the start (the engine's
// first stream is the one that would otherwise play on the host's speakers),
// steady afterwards.
export function routeDelayMs(elapsedMs: number, steadyMs: number = ROUTE_INTERVAL_MS): number {
  return elapsedMs < ROUTE_STARTUP_MS ? Math.min(ROUTE_STARTUP_INTERVAL_MS, steadyMs) : steadyMs;
}

// The command to give the person who must remove an untagged sink by hand.
export function untaggedRemoval(moduleId: string): string {
  return `${unloadSinkCommand(moduleId).file} ${unloadSinkCommand(moduleId).args.join(' ')}`;
}

// Whether a process is still running. Signal 0 sends nothing; EPERM means the
// process exists but belongs to someone else, so it still counts as alive.
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

// The streams of one process that are not yet on the given sink.
export function streamsToMove(inputs: SinkInput[], pid: number, sinkIndex: string): string[] {
  return inputs.filter((input) => input.pid === String(pid) && input.sink !== sinkIndex).map((input) => input.index);
}

export interface RouteHooks {
  // pactl worked again after a run of failures.
  onRecovered?: () => void;
  // Called once if no stream from the process has appeared after silentAfterMs.
  onNoStream?: () => void;
  silentAfterMs?: number;
}

// Creates and removes one runner's null sink. load() rejects when pactl fails,
// the monitor doesn't show up, or another runner may be using this display's
// sink; callers then refuse audio capture.
export class NullSink implements Stoppable {
  readonly name: string;
  readonly monitor: string;
  private moduleId: string | null = null;
  private stopped = false;
  private closing = false;

  constructor(
    display: string,
    private readonly ownerPid: number = process.pid,
    private readonly pactl: PactlRun = runPactl,
  ) {
    this.name = sinkNameFor(display);
    this.monitor = monitorOf(this.name);
  }

  // The display's sink is named after the display, so a sink with this name is
  // only ever loaded by a runner on that display. The rules:
  //  - a same-name sink whose owner is still running is left alone and this
  //    runner refuses to load a duplicate;
  //  - a same-name sink with no owner tag is left alone too: nothing says whether
  //    it is in use, so this runner refuses and prints the command to remove it;
  //  - a same-name sink whose owner has stopped is removed;
  //  - two runners that start at the same moment can both pass the checks above
  //    before either has loaded. After loading, each looks again, and the one
  //    whose module has the higher number backs off and unloads only its own.
  async load(): Promise<void> {
    const owners = sinkModules(await this.pactl(['list', 'short', 'modules']), this.name);
    const live = owners.find((owner) => owner.ownerPid !== null && isProcessAlive(owner.ownerPid));
    if (live) {
      throw new Error(`The audio sink ${this.name} belongs to a runner that is still running (pid ${live.ownerPid}).`);
    }
    const untagged = owners.filter((owner) => owner.ownerPid === null);
    if (untagged.length > 0) {
      const commands = untagged.map((owner) => untaggedRemoval(owner.id)).join(' and ');
      throw new Error(
        `The audio sink ${this.name} has no owner tag, so it may be in use and was not removed. If it is stale, run: ${commands}`,
      );
    }
    for (const stale of owners) {
      const unload = unloadSinkCommand(stale.id);
      await this.pactl(unload.args);
    }
    const load = loadSinkCommand(this.name, this.ownerPid);
    this.moduleId = parseModuleId(await this.pactl(load.args));
    await this.yieldToEarlierRunner();
    if (!hasSource(await this.pactl(['list', 'short', 'sources']), this.monitor)) {
      await this.stop();
      throw new Error(`The audio sink ${this.name} did not appear.`);
    }
  }

  // The same-moment case: another module with this sink's name loaded around the
  // same time. Module numbers only go up, so both runners agree on who was first.
  // The later one unloads its own module and refuses; the earlier one carries on.
  private async yieldToEarlierRunner(): Promise<void> {
    if (this.moduleId === null) return;
    const mine = Number(this.moduleId);
    const others = sinkModules(await this.pactl(['list', 'short', 'modules']), this.name).filter((m) => m.id !== this.moduleId);
    for (const other of others) {
      if (other.ownerPid !== null && !isProcessAlive(other.ownerPid)) {
        // A stopped runner's sink that appeared since the first look.
        await this.pactl(unloadSinkCommand(other.id).args);
        continue;
      }
      if (Number(other.id) < mine) {
        await this.stop();
        throw new Error(
          `Another runner started on this display at the same moment and loaded the audio sink ${this.name} first.`,
        );
      }
    }
  }

  // Keeps a process's audio on this sink until stop(). SDL connects to the
  // host's default sink by name and ignores PULSE_SINK, and it can open its
  // stream late or open a new one, so this watches rather than trying once.
  // A pactl call that fails is reported through onError (once per run of
  // failures with the same message) and tried again on the next pass; only
  // stop() ends the loop.
  // onMove is called with the count each time streams are moved. Resolves with
  // the total moved when the sink stops.
  async routeProcess(
    pid: number,
    onMove?: (moved: number) => void,
    intervalMs = ROUTE_INTERVAL_MS,
    onError?: (message: string) => void,
    hooks: RouteHooks = {},
  ): Promise<number> {
    const started = Date.now();
    const silentAfterMs = hooks.silentAfterMs ?? ROUTE_SILENT_NOTICE_MS;
    let sinkIndex: string | null = null;
    let total = 0;
    let lastFailure: string | null = null;
    let seenStream = false;
    let noticed = false;
    while (!this.closing) {
      try {
        sinkIndex ??= await this.indexOf();
        const inputs = parseSinkInputs(await this.pactl(['list', 'sink-inputs']));
        if (inputs.some((input) => input.pid === String(pid))) seenStream = true;
        const pending = streamsToMove(inputs, pid, sinkIndex);
        for (const index of pending) {
          await this.pactl(['move-sink-input', index, sinkIndex]);
          total++;
        }
        if (pending.length > 0) onMove?.(pending.length);
        if (lastFailure !== null) {
          lastFailure = null;
          hooks.onRecovered?.();
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (message !== lastFailure) onError?.(message);
        lastFailure = message;
      }
      if (!seenStream && !noticed && Date.now() - started >= silentAfterMs) {
        noticed = true;
        hooks.onNoStream?.();
      }
      const elapsed = Date.now() - started;
      await new Promise((resolve) => setTimeout(resolve, routeDelayMs(elapsed, intervalMs)));
    }
    return total;
  }

  // This runner's own sink, found by the module that loaded it, so a second sink
  // with the same name (from a runner that started at the same moment) is never
  // picked by mistake.
  private async indexOf(): Promise<string> {
    const sinks = parseSinks(await this.pactl(['list', 'sinks']));
    const mine = sinks.find((sink) => sink.name === this.name && (this.moduleId === null || sink.ownerModule === this.moduleId));
    if (!mine) throw new Error(`The audio sink ${this.name} is not listed.`);
    return mine.index;
  }

  async stop(): Promise<void> {
    this.closing = true;
    if (this.moduleId === null || this.stopped) return;
    this.stopped = true;
    const unload = unloadSinkCommand(this.moduleId);
    await this.pactl(unload.args);
  }

  stopNow(): void {
    this.closing = true;
    if (this.moduleId === null || this.stopped) return;
    this.stopped = true;
    const unload = unloadSinkCommand(this.moduleId);
    try {
      execFileSync(unload.file, unload.args, { timeout: PACTL_TIMEOUT_MS, stdio: 'ignore' });
    } catch {
      // Nothing more can be done at process exit; the sink is a null sink with no files.
    }
  }
}
