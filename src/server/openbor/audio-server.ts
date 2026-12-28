// OpenBOR spike (phase 3, #7): a sound server of the runner's own, so the
// engine's sound can never play on a real output (#176).
//
// SDL connects to the host's default sink by name and ignores PULSE_SINK, so on
// the host's sound server the engine's first stream starts on the speakers and
// is moved afterwards (audio.ts, routeProcess). Here the runner starts a small
// PipeWire of its own instead (pipewire, wireplumber, pipewire-pulse) in a
// private folder. It has no sound card, no Bluetooth and no network speakers:
// the only sink in it is the runner's null sink, which is made the default.
// The engine and the capture are pointed at it with PULSE_SERVER, so there is
// nothing else for a stream to land on. The server's state (including
// WirePlumber's stream memory) lives in that folder too, so the user's own
// sound settings are never read or changed.
//
// Nothing here is used by the server; run-spike.ts wires it in.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { childStoppable, type ChildLike, type Stoppable } from './session';
import { makePactlRun, type PactlRun } from './audio';

// OPENBOR_AUDIO_SERVER: "private" (default) starts the runner's own server;
// "shared" uses the host's server and moves the engine's stream afterwards
// (the old way: the first moment of sound can play on the default output).
export type AudioMode = 'private' | 'shared';

export function audioModeFromEnv(env: NodeJS.ProcessEnv = process.env): AudioMode | string {
  const value = env.OPENBOR_AUDIO_SERVER;
  if (value === undefined || value === '' || value === 'private') return 'private';
  if (value === 'shared') return 'shared';
  return `OPENBOR_AUDIO_SERVER must be "private" or "shared", not "${value}".`;
}

// The only sink a fresh server has: PipeWire's silent placeholder.
const PLACEHOLDER_SINK = 'auto_null';
// A unix socket path may not be longer than about 107 bytes.
const MAX_SOCKET_PATH = 100;
const READY_TIMEOUT_MS = 10_000;
const POLL_MS = 50;
const SINK_CHECK_MS = 5_000;
const LOG_TAIL_BYTES = 600;

// Variables that would point the server or its clients at the user's session.
export const PRIVATE_UNSET = [
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'WAYLAND_SOCKET',
  'DBUS_SESSION_BUS_ADDRESS',
  'PULSE_SERVER',
  'PULSE_SINK',
  'PULSE_SOURCE',
  'PULSE_RUNTIME_PATH',
  'PIPEWIRE_REMOTE',
  'PIPEWIRE_CORE',
  'PIPEWIRE_CONFIG_DIR',
  'PIPEWIRE_CONFIG_NAME',
  'PIPEWIRE_CONFIG_PREFIX',
  'WIREPLUMBER_CONFIG_DIR',
];

// The environment of the server's three processes: everything of the user's
// session is replaced by paths inside dir.
export function serverEnv(dir: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...base };
  for (const name of PRIVATE_UNSET) delete out[name];
  return {
    ...out,
    PIPEWIRE_RUNTIME_DIR: path.join(dir, 'run'),
    XDG_RUNTIME_DIR: path.join(dir, 'run'),
    XDG_CONFIG_HOME: path.join(dir, 'config'),
    XDG_STATE_HOME: path.join(dir, 'state'),
    XDG_CACHE_HOME: path.join(dir, 'cache'),
  };
}

// The address clients (the engine, pactl, the capture) connect to.
export function pulseServerFor(dir: string): string {
  return `unix:${path.join(dir, 'run', 'pulse', 'native')}`;
}

// A runner killed with SIGKILL leaves its folder and its three processes behind.
// The next runner clears them up, so it has to tell a dead runner's folder from
// a live one's. Each folder's `owner` file names its runner: process id, start
// time (ids are reused) and process namespace (another container's ids mean
// nothing here).

/** When a process started (clock ticks since boot), or null if it is not running. */
function startTime(pid: number): string | null {
  try {
    // Fields after the name, which is in brackets and may hold spaces: state is the first, start time the 20th.
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return fields[0] === 'Z' || fields[0] === 'X' ? null : (fields[19] ?? null);
  } catch {
    return null;
  }
}

function pidNamespace(): string | null {
  try {
    return fs.readlinkSync('/proc/self/ns/pid');
  } catch {
    return null;
  }
}

/** The text of the `owner` file for a runner with this process id. */
export function ownerRecord(pid: number): string {
  return `${pid} ${startTime(pid)} ${pidNamespace()}\n`;
}

// True only when the record is complete, from this namespace, and its runner is gone.
function ownerIsDead(record: string): boolean {
  const match = /^([1-9]\d*) (\d+) (pid:\[\d+\])\n$/.exec(record);
  if (!match || match[3] !== pidNamespace()) return false;
  return startTime(Number(match[1])) !== match[2];
}

// Whether a process was started by the server in this folder. The process's own
// environment says so; a process id alone could by now be anything of the user's.
function belongsTo(dir: string, pid: number): boolean {
  try {
    return fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(`PIPEWIRE_RUNTIME_DIR=${path.join(dir, 'run')}`);
  } catch {
    return false;
  }
}

// The three programs a runner's own server is made of. The sweep ends only these, by name too.
const SERVER_COMMANDS = new Set(['pipewire', 'wireplumber', 'pipewire-pulse']);

/** The program name of a process (/proc comm), or null if it can't be read. */
function commandOf(pid: number): string | null {
  try {
    return fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
  } catch {
    return null;
  }
}

/**
 * Ends the servers that killed runners left in baseDir and removes their
 * folders. A folder is left alone if its runner is alive, if it has no readable
 * `owner` file, or if it is another user's. In a dead runner's folder only the
 * three server programs are ended; anything else listed there is left running.
 * Returns the folders removed.
 */
export function removeStaleServers(baseDir = '/tmp'): string[] {
  const removed: string[] = [];
  let names: string[];
  try {
    names = fs.readdirSync(baseDir).filter((name) => /^phaud-[A-Za-z0-9]{6}$/.test(name));
  } catch {
    return removed;
  }
  for (const name of names) {
    const dir = path.join(baseDir, name);
    try {
      const stat = fs.lstatSync(dir);
      if (!stat.isDirectory() || stat.uid !== process.getuid?.()) continue;
      if (!ownerIsDead(fs.readFileSync(path.join(dir, 'owner'), 'utf8'))) continue;
      const pidsFile = path.join(dir, 'pids');
      const pids = fs.existsSync(pidsFile) ? fs.readFileSync(pidsFile, 'utf8').split('\n') : [];
      for (const pid of pids.filter((line) => /^[1-9]\d*$/.test(line)).map(Number)) {
        if (belongsTo(dir, pid) && SERVER_COMMANDS.has(commandOf(pid) ?? '')) process.kill(pid, 'SIGKILL');
      }
      fs.rmSync(dir, { recursive: true, force: true });
      removed.push(dir);
    } catch {
      // Not readable, or another runner is clearing it up: leave it.
    }
  }
  return removed;
}

// The sinks a runner's own server must not have: anything but the placeholder
// (and the runner's own null sink). A real output here means the server is not
// as private as it should be.
export function unexpectedSinks(shortListing: string, allowed: readonly string[] = []): string[] {
  const names: string[] = [];
  for (const line of shortListing.split('\n')) {
    const name = line.split('\t')[1];
    if (name) names.push(name);
  }
  return names.filter((name) => name !== PLACEHOLDER_SINK && !allowed.includes(name));
}

// Turns off PipeWire's network speaker discovery (AirPlay/RAOP), which the
// default configuration loads and which would list the user's speakers here.
const PIPEWIRE_DROP_IN = 'context.properties = { module.raop = false }\n';

export type SpawnChild = (file: string, args: string[], options: { env: NodeJS.ProcessEnv; log: number }) => ChildLike;

/**
 * The command that starts file so that the kernel kills it when the runner
 * dies, even by SIGKILL. setpriv replaces itself with the program, so the
 * process id stays the same. Without setpriv the next runner's sweep still
 * clears up (removeStaleServers).
 */
export function dieWithRunner(file: string, args: string[], setpriv: boolean): [string, string[]] {
  return setpriv ? ['setpriv', ['--pdeathsig', 'KILL', '--', file, ...args]] : [file, args];
}

const hasSetpriv = ['/usr/bin/setpriv', '/bin/setpriv'].some((file) => fs.existsSync(file));

export const spawnChild: SpawnChild = (file, args, options) => {
  const [command, commandArgs] = dieWithRunner(file, args, hasSetpriv);
  return spawn(command, commandArgs, { env: options.env, stdio: ['ignore', options.log, options.log] }) as ChildLike;
};

export interface PrivateAudioServerOptions {
  /** Where the private folder is made (default /tmp: socket paths must stay short). */
  baseDir?: string;
  spawnChild?: SpawnChild;
  /** Makes the pactl runner for a server address; tests pass a fake. */
  pactlFor?: (server: string) => PactlRun;
  /** The server stopped on its own after it had started. */
  onFail?: (reason: string) => void;
  readyTimeoutMs?: number;
  /** How often watchSinks() looks again. */
  sinkCheckMs?: number;
  env?: NodeJS.ProcessEnv;
}

// The runner's own PipeWire. start() resolves once its sound server answers and
// has only the placeholder sink; stop() ends the three processes and removes the folder.
export class PrivateAudioServer implements Stoppable {
  readonly name = 'Private audio server';
  readonly dir: string;
  readonly pulseServer: string;
  private readonly spawnChildFn: SpawnChild;
  private readonly pactlFor: (server: string) => PactlRun;
  private readonly readyTimeoutMs: number;
  private readonly parts: { name: string; stoppable: Stoppable; child: ChildLike }[] = [];
  private logFd: number | null = null;
  private ready = false;
  private stopping = false;
  private removed = false;
  private sinkTimer: ReturnType<typeof setInterval> | null = null;
  private failure: string | null = null;

  constructor(private readonly options: PrivateAudioServerOptions = {}) {
    this.spawnChildFn = options.spawnChild ?? spawnChild;
    this.pactlFor = options.pactlFor ?? makePactlRun;
    this.readyTimeoutMs = options.readyTimeoutMs ?? READY_TIMEOUT_MS;
    this.dir = fs.mkdtempSync(path.join(options.baseDir ?? '/tmp', 'phaud-'));
    fs.writeFileSync(path.join(this.dir, 'owner'), ownerRecord(process.pid));
    this.pulseServer = pulseServerFor(this.dir);
  }

  /** The pactl runner for this server (never the host's). */
  pactl(): PactlRun {
    return this.pactlFor(this.pulseServer);
  }

  async start(): Promise<void> {
    removeStaleServers(this.options.baseDir);
    try {
      await this.startParts();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const tail = this.logTail();
      await this.stop();
      throw new Error(tail ? `${message} (server log: ${tail})` : message);
    }
  }

  private async startParts(): Promise<void> {
    if (this.pulseServer.length - 'unix:'.length > MAX_SOCKET_PATH) {
      throw new Error(`The private audio folder path is too long for a socket (${this.dir}).`);
    }
    fs.chmodSync(this.dir, 0o700);
    for (const sub of ['run', 'state', 'cache']) fs.mkdirSync(path.join(this.dir, sub), { mode: 0o700 });
    const dropIn = path.join(this.dir, 'config', 'pipewire', 'pipewire.conf.d');
    fs.mkdirSync(dropIn, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dropIn, '99-playhall-private.conf'), PIPEWIRE_DROP_IN);
    this.logFd = fs.openSync(path.join(this.dir, 'server.log'), 'a', 0o600);

    const env = serverEnv(this.dir, this.options.env);
    // No sound card, Bluetooth or camera monitors: wireplumber's "policy" profile
    // only links streams to what is there.
    this.spawnPart('pipewire', 'pipewire', [], env);
    await this.waitFor(() => fs.existsSync(path.join(this.dir, 'run', 'pipewire-0')), 'pipewire did not open its socket');
    this.spawnPart('wireplumber', 'wireplumber', ['-p', 'policy'], env);
    this.spawnPart('pipewire-pulse', 'pipewire-pulse', [], env);

    const pactl = this.pactl();
    await this.waitFor(async () => {
      try {
        await pactl(['info']);
        return true;
      } catch {
        return false;
      }
    }, 'the private sound server did not answer');
    // Fail closed: if anything but the placeholder is here, a stream could reach a real output.
    const extra = unexpectedSinks(await pactl(['list', 'short', 'sinks']));
    if (extra.length > 0) {
      throw new Error(`The private sound server is not private: it lists ${extra.join(', ')}. Refusing to use it.`);
    }
    this.ready = true;
  }

  /**
   * Looks at the sinks now and then again for as long as the server runs, since
   * one can appear after start(). Anything but the placeholder and the allowed
   * sinks is reported through onFail: a stream could be moved onto it.
   */
  watchSinks(allowed: readonly string[]): void {
    const check = async () => {
      let listing: string;
      try {
        listing = await this.pactl()(['list', 'short', 'sinks']);
      } catch {
        return; // a part that died is reported by partEnded
      }
      const extra = unexpectedSinks(listing, allowed);
      if (extra.length === 0 || this.stopping) return;
      this.stopWatching();
      this.options.onFail?.(`The private sound server is no longer private: it lists ${extra.join(', ')}.`);
    };
    this.stopWatching();
    this.sinkTimer = setInterval(() => void check(), this.options.sinkCheckMs ?? SINK_CHECK_MS);
    this.sinkTimer.unref();
    void check();
  }

  private stopWatching(): void {
    if (this.sinkTimer) clearInterval(this.sinkTimer);
    this.sinkTimer = null;
  }

  private spawnPart(name: string, file: string, args: string[], env: NodeJS.ProcessEnv): void {
    const child = this.spawnChildFn(file, args, { env, log: this.logFd as number });
    const part = { name, child, stoppable: childStoppable(name, child) };
    this.parts.push(part);
    // So that the next runner can end them if this one is killed with SIGKILL (removeStaleServers).
    if (child.pid !== undefined) fs.appendFileSync(path.join(this.dir, 'pids'), `${child.pid}\n`);
    child.on('error', (err: Error) => this.partEnded(name, `could not start: ${err.message}; it needs pipewire, wireplumber and pipewire-pulse installed`));
    child.on('exit', (code: number | null, signal: NodeJS.Signals | null) =>
      this.partEnded(name, code !== null ? `exit code ${code}` : `signal ${signal}`),
    );
  }

  private partEnded(name: string, how: string): void {
    if (this.stopping) return;
    this.failure ??= `${name} stopped (${how})`;
    if (this.ready) this.options.onFail?.(`The private audio server stopped: ${name} (${how}).`);
  }

  // Polls until the check passes. Gives up when a part has died or time is up.
  private async waitFor(check: () => boolean | Promise<boolean>, what: string): Promise<void> {
    const deadline = Date.now() + this.readyTimeoutMs;
    for (;;) {
      if (this.failure) throw new Error(`The private audio server could not start: ${this.failure}.`);
      if (await check()) return;
      if (Date.now() >= deadline) throw new Error(`The private audio server could not start: ${what}.`);
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }

  private logTail(): string {
    try {
      const text = fs.readFileSync(path.join(this.dir, 'server.log'), 'utf8');
      return text.slice(-LOG_TAIL_BYTES).replace(/\s+/g, ' ').trim();
    } catch {
      return '';
    }
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.stopWatching();
    // The sound server first, the core last.
    for (const part of [...this.parts].reverse()) await part.stoppable.stop();
    this.cleanUp();
  }

  stopNow(): void {
    this.stopping = true;
    this.stopWatching();
    for (const part of [...this.parts].reverse()) part.stoppable.stopNow();
    this.cleanUp();
  }

  private cleanUp(): void {
    if (this.removed) return;
    this.removed = true;
    if (this.logFd !== null) {
      try {
        fs.closeSync(this.logFd);
      } catch {
        // already closed
      }
    }
    // Only the folder this server made (mkdtemp under baseDir, named phaud-*).
    if (path.basename(this.dir).startsWith('phaud-') && path.dirname(this.dir) === (this.options.baseDir ?? '/tmp')) {
      fs.rmSync(this.dir, { recursive: true, force: true });
    }
  }
}
