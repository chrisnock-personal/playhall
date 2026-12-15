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

// Creates and removes one runner's null sink. load() rejects when pactl fails,
// the monitor doesn't show up, or another running runner already owns this
// display's sink; callers then refuse audio capture.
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
  // only ever loaded by a runner on that display. Two runners on one display
  // can't both be up (Xvfb refuses the second), so the rule is:
  //  - a same-name sink whose owner is still running is left alone and this
  //    runner refuses to load a duplicate;
  //  - a same-name sink whose owner has stopped (or was never tagged) is removed.
  async load(): Promise<void> {
    const owners = sinkModules(await this.pactl(['list', 'short', 'modules']), this.name);
    const live = owners.find((owner) => owner.ownerPid !== null && isProcessAlive(owner.ownerPid));
    if (live) {
      throw new Error(`The audio sink ${this.name} belongs to a runner that is still running (pid ${live.ownerPid}).`);
    }
    for (const stale of owners) {
      const unload = unloadSinkCommand(stale.id);
      await this.pactl(unload.args);
    }
    const load = loadSinkCommand(this.name, this.ownerPid);
    this.moduleId = parseModuleId(await this.pactl(load.args));
    if (!hasSource(await this.pactl(['list', 'short', 'sources']), this.monitor)) {
      await this.stop();
      throw new Error(`The audio sink ${this.name} did not appear.`);
    }
  }

  // Keeps a process's audio on this sink until stop(). SDL connects to the
  // host's default sink by name and ignores PULSE_SINK, and it can open its
  // stream late or open a new one, so this watches rather than trying once.
  // onMove is called with the count each time streams are moved. Resolves with
  // the total moved when the sink stops.
  async routeProcess(
    pid: number,
    onMove?: (moved: number) => void,
    intervalMs = ROUTE_INTERVAL_MS,
  ): Promise<number> {
    const sinkIndex = await this.indexOf();
    let total = 0;
    while (!this.closing) {
      const pending = streamsToMove(parseSinkInputs(await this.pactl(['list', 'sink-inputs'])), pid, sinkIndex);
      for (const index of pending) {
        await this.pactl(['move-sink-input', index, this.name]);
        total++;
      }
      if (pending.length > 0) onMove?.(pending.length);
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
    return total;
  }

  private async indexOf(): Promise<string> {
    const line = (await this.pactl(['list', 'short', 'sinks'])).split('\n').find((row) => row.split('\t')[1] === this.name);
    if (!line) throw new Error(`The audio sink ${this.name} is not listed.`);
    return line.split('\t')[0];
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
