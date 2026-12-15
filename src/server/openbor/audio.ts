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

// One sink per runner, named after its X display so two runners never share one.
export function sinkNameFor(display: string): string {
  if (!DISPLAY.test(display)) throw new Error(`The display must look like :99, not "${display}".`);
  return `playhall_openbor_${display.slice(1)}`;
}

// A null sink's monitor is the source that replays what is played into the sink.
export function monitorOf(sink: string): string {
  return `${sink}.monitor`;
}

export function loadSinkCommand(sink: string): Command {
  return {
    file: 'pactl',
    args: ['load-module', 'module-null-sink', `sink_name=${sink}`, 'sink_properties=device.description=Playhall-OpenBOR'],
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

// Null-sink modules already loaded under this sink's name (from a run that was
// killed before it could clean up). Two sinks with one name make routing pick
// the wrong one, so they are removed before a new one is loaded.
export function staleSinkModules(listing: string, sink: string): string[] {
  const ids: string[] = [];
  for (const line of listing.split('\n')) {
    const [id = '', type = '', args = ''] = line.split('\t');
    if (type === 'module-null-sink' && args.split(' ').includes(`sink_name=${sink}`) && MODULE_ID.test(id)) {
      ids.push(id);
    }
  }
  return ids;
}

// The streams of one process that are not yet on the given sink.
export function streamsToMove(inputs: SinkInput[], pid: number, sinkIndex: string): string[] {
  return inputs.filter((input) => input.pid === String(pid) && input.sink !== sinkIndex).map((input) => input.index);
}

// Creates and removes one runner's null sink. load() rejects when pactl fails
// or the monitor doesn't show up; callers then refuse audio capture.
export class NullSink implements Stoppable {
  readonly name: string;
  readonly monitor: string;
  private moduleId: string | null = null;
  private stopped = false;
  private closing = false;

  constructor(display: string) {
    this.name = sinkNameFor(display);
    this.monitor = monitorOf(this.name);
  }

  async load(): Promise<void> {
    const modules = await execFileAsync('pactl', ['list', 'short', 'modules'], { timeout: PACTL_TIMEOUT_MS });
    for (const stale of staleSinkModules(modules.stdout, this.name)) {
      const unload = unloadSinkCommand(stale);
      await execFileAsync(unload.file, unload.args, { timeout: PACTL_TIMEOUT_MS });
    }
    const load = loadSinkCommand(this.name);
    const { stdout } = await execFileAsync(load.file, load.args, { timeout: PACTL_TIMEOUT_MS });
    this.moduleId = parseModuleId(stdout);
    const list = await execFileAsync('pactl', ['list', 'short', 'sources'], { timeout: PACTL_TIMEOUT_MS });
    if (!hasSource(list.stdout, this.monitor)) {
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
      const { stdout } = await execFileAsync('pactl', ['list', 'sink-inputs'], { timeout: PACTL_TIMEOUT_MS });
      const pending = streamsToMove(parseSinkInputs(stdout), pid, sinkIndex);
      for (const index of pending) {
        await execFileAsync('pactl', ['move-sink-input', index, this.name], { timeout: PACTL_TIMEOUT_MS });
        total++;
      }
      if (pending.length > 0) onMove?.(pending.length);
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
    return total;
  }

  private async indexOf(): Promise<string> {
    const { stdout } = await execFileAsync('pactl', ['list', 'short', 'sinks'], { timeout: PACTL_TIMEOUT_MS });
    const line = stdout.split('\n').find((row) => row.split('\t')[1] === this.name);
    if (!line) throw new Error(`The audio sink ${this.name} is not listed.`);
    return line.split('\t')[0];
  }

  async stop(): Promise<void> {
    this.closing = true;
    if (this.moduleId === null || this.stopped) return;
    this.stopped = true;
    const unload = unloadSinkCommand(this.moduleId);
    await execFileAsync(unload.file, unload.args, { timeout: PACTL_TIMEOUT_MS });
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
