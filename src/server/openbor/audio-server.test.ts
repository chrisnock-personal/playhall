import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter, once } from 'node:events';
import { spawn, type ChildProcess } from 'node:child_process';
import {
  PrivateAudioServer,
  audioModeFromEnv,
  dieWithRunner,
  ownerRecord,
  pulseServerFor,
  removeStaleServers,
  serverEnv,
  unexpectedSinks,
  PRIVATE_UNSET,
  type SpawnChild,
} from './audio-server';
import type { PactlRun } from './audio';

test('the audio server mode is private unless shared is asked for, and anything else is refused', () => {
  assert.equal(audioModeFromEnv({}), 'private');
  assert.equal(audioModeFromEnv({ OPENBOR_AUDIO_SERVER: '' }), 'private');
  assert.equal(audioModeFromEnv({ OPENBOR_AUDIO_SERVER: 'private' }), 'private');
  assert.equal(audioModeFromEnv({ OPENBOR_AUDIO_SERVER: 'shared' }), 'shared');
  assert.match(audioModeFromEnv({ OPENBOR_AUDIO_SERVER: 'host' }), /must be "private" or "shared"/);
});

test('the server\'s environment points every path into its own folder and drops the user\'s session', () => {
  const env = serverEnv('/tmp/phaud-x', {
    HOME: '/home/u',
    PATH: '/usr/bin',
    DISPLAY: ':0',
    WAYLAND_DISPLAY: 'wayland-0',
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
    PULSE_SERVER: 'unix:/run/user/1000/pulse/native',
    PIPEWIRE_REMOTE: 'pipewire-0',
    XDG_STATE_HOME: '/home/u/.local/state',
    XDG_RUNTIME_DIR: '/run/user/1000',
  });
  assert.equal(env.PIPEWIRE_RUNTIME_DIR, '/tmp/phaud-x/run');
  assert.equal(env.XDG_RUNTIME_DIR, '/tmp/phaud-x/run');
  assert.equal(env.XDG_STATE_HOME, '/tmp/phaud-x/state', 'WirePlumber\'s stream memory never touches the user\'s');
  assert.equal(env.XDG_CONFIG_HOME, '/tmp/phaud-x/config');
  assert.equal(env.PATH, '/usr/bin', 'the rest is kept so the binaries are found');
  for (const name of PRIVATE_UNSET) assert.equal(env[name], undefined, `${name} is removed`);
  assert.equal(pulseServerFor('/tmp/phaud-x'), 'unix:/tmp/phaud-x/run/pulse/native');
});

test('only the placeholder sink and allowed sinks are fine; anything else is a real output', () => {
  const listing = '43\tauto_null\tPipeWire\tfloat32le 2ch 48000Hz\tSUSPENDED\n39\traop_sink.Living-Room\tPipeWire\ts16le\tSUSPENDED\n';
  assert.deepEqual(unexpectedSinks(listing), ['raop_sink.Living-Room']);
  assert.deepEqual(unexpectedSinks('43\tauto_null\tPipeWire\n'), []);
  assert.deepEqual(unexpectedSinks('43\tauto_null\tPipeWire\n9\tplayhall_openbor_99\tPipeWire\n', ['playhall_openbor_99']), []);
  assert.deepEqual(unexpectedSinks(''), []);
});

// Fake processes: each records how it was started and exits when killed.
function fakeSpawn(options: { onSpawn?: (file: string) => void; dieOnSpawn?: string } = {}) {
  const started: { file: string; args: string[]; env: NodeJS.ProcessEnv; kills: string[] }[] = [];
  const children: EventEmitter[] = [];
  let pid = 1000;
  const spawnChild: SpawnChild = (file, args, o) => {
    const child = Object.assign(new EventEmitter(), {
      pid: ++pid,
      kill(signal?: NodeJS.Signals) {
        record.kills.push(signal ?? 'SIGTERM');
        setImmediate(() => child.emit('exit', null, signal ?? 'SIGTERM'));
        return true;
      },
    });
    const record = { file, args, env: o.env, kills: [] as string[] };
    started.push(record);
    children.push(child);
    options.onSpawn?.(file);
    if (options.dieOnSpawn === file) setImmediate(() => child.emit('exit', 1, null));
    return child;
  };
  return { spawnChild, started, children };
}

function tmpBase(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'phaud-test-'));
}

// A fake sound server that answers once `ready` is true and lists the given sinks.
function fakePactl(sinks: string, ready = () => true): PactlRun {
  return async (args) => {
    if (!ready()) throw new Error('Connection refused');
    if (args[0] === 'info') return 'Server Name: PulseAudio (on PipeWire)\n';
    if (args[0] === 'list' && args[2] === 'sinks') return sinks;
    throw new Error(`unexpected pactl call: ${args.join(' ')}`);
  };
}

function makeServer(base: string, spawned: ReturnType<typeof fakeSpawn>, pactl: PactlRun, extra: object = {}) {
  return new PrivateAudioServer({
    baseDir: base,
    spawnChild: spawned.spawnChild,
    pactlFor: () => pactl,
    readyTimeoutMs: 400,
    env: { PATH: '/usr/bin', DISPLAY: ':0' },
    ...extra,
  });
}

test('start runs pipewire, then wireplumber without hardware, then pipewire-pulse, all inside the private folder', async () => {
  const base = tmpBase();
  try {
    let server!: PrivateAudioServer;
    const spawned = fakeSpawn({
      onSpawn: (file) => {
        if (file === 'pipewire') fs.writeFileSync(path.join(server.dir, 'run', 'pipewire-0'), '');
      },
    });
    server = makeServer(base, spawned, fakePactl('43\tauto_null\tPipeWire\n'));
    await server.start();
    assert.deepEqual(spawned.started.map((s) => [s.file, s.args]), [
      ['pipewire', []],
      ['wireplumber', ['-p', 'policy']],
      ['pipewire-pulse', []],
    ]);
    for (const part of spawned.started) {
      assert.equal(part.env.XDG_STATE_HOME, path.join(server.dir, 'state'));
      assert.equal(part.env.DISPLAY, undefined);
    }
    assert.equal(fs.statSync(server.dir).mode & 0o777, 0o700, 'only the user can open the socket folder');
    assert.match(
      fs.readFileSync(path.join(server.dir, 'config', 'pipewire', 'pipewire.conf.d', '99-playhall-private.conf'), 'utf8'),
      /module\.raop = false/,
      'network speaker discovery is off',
    );
    assert.equal(server.pulseServer, `unix:${server.dir}/run/pulse/native`);
    assert.equal(fs.readFileSync(path.join(server.dir, 'pids'), 'utf8'), '1001\n1002\n1003\n', 'the pids are written down for the next runner');
    assert.equal(fs.readFileSync(path.join(server.dir, 'owner'), 'utf8'), ownerRecord(process.pid));
    await server.stop();
    assert.equal(fs.existsSync(server.dir), false, 'the folder is removed');
    assert.deepEqual(spawned.started.map((s) => s.kills), [['SIGTERM'], ['SIGTERM'], ['SIGTERM']]);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('a server that lists a real output is refused and fully removed', async () => {
  const base = tmpBase();
  try {
    let server!: PrivateAudioServer;
    const spawned = fakeSpawn({ onSpawn: (f) => f === 'pipewire' && fs.writeFileSync(path.join(server.dir, 'run', 'pipewire-0'), '') });
    server = makeServer(base, spawned, fakePactl('43\tauto_null\tPipeWire\n39\traop_sink.Living-Room\tPipeWire\n'));
    await assert.rejects(server.start(), /not private: it lists raop_sink\.Living-Room/);
    assert.equal(fs.existsSync(server.dir), false);
    assert.equal(spawned.started.length, 3);
    assert.ok(spawned.started.every((s) => s.kills.length > 0), 'every process was stopped');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('a missing binary is reported with what to install, and nothing is left behind', async () => {
  const base = tmpBase();
  try {
    const spawnChild: SpawnChild = () => {
      const child = Object.assign(new EventEmitter(), { pid: undefined, kill: () => false });
      setImmediate(() => child.emit('error', new Error('spawn pipewire ENOENT')));
      return child;
    };
    const server = new PrivateAudioServer({ baseDir: base, spawnChild, pactlFor: () => fakePactl(''), readyTimeoutMs: 400 });
    await assert.rejects(server.start(), /spawn pipewire ENOENT.*needs pipewire, wireplumber and pipewire-pulse/);
    assert.equal(fs.existsSync(server.dir), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('a part that exits while starting fails the start, with the log\'s end in the message', async () => {
  const base = tmpBase();
  try {
    let server!: PrivateAudioServer;
    const spawned = fakeSpawn({
      onSpawn: (file) => {
        if (file === 'pipewire') {
          fs.writeFileSync(path.join(server.dir, 'run', 'pipewire-0'), '');
          fs.appendFileSync(path.join(server.dir, 'server.log'), 'config error: bad thing\n');
        }
      },
      dieOnSpawn: 'wireplumber',
    });
    server = makeServer(base, spawned, fakePactl('', () => false));
    await assert.rejects(server.start(), /wireplumber stopped \(exit code 1\).*config error: bad thing/s);
    assert.equal(fs.existsSync(server.dir), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('a server that never answers fails after the timeout instead of waiting forever', async () => {
  const base = tmpBase();
  try {
    let server!: PrivateAudioServer;
    const spawned = fakeSpawn({ onSpawn: (f) => f === 'pipewire' && fs.writeFileSync(path.join(server.dir, 'run', 'pipewire-0'), '') });
    server = makeServer(base, spawned, fakePactl('', () => false), { readyTimeoutMs: 150 });
    await assert.rejects(server.start(), /did not answer/);
    assert.equal(fs.existsSync(server.dir), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('if a part dies after the server was ready, onFail says so; a stop does not', async () => {
  const base = tmpBase();
  try {
    const failures: string[] = [];
    let server!: PrivateAudioServer;
    const spawned = fakeSpawn({ onSpawn: (f) => f === 'pipewire' && fs.writeFileSync(path.join(server.dir, 'run', 'pipewire-0'), '') });
    server = makeServer(base, spawned, fakePactl('43\tauto_null\tPipeWire\n'), { onFail: (r: string) => failures.push(r) });
    await server.start();
    spawned.children[1].emit('exit', null, 'SIGSEGV');
    assert.deepEqual(failures, ['The private audio server stopped: wireplumber (signal SIGSEGV).']);
    await server.stop();
    assert.equal(failures.length, 1, 'stopping on purpose is not a failure');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('stopNow kills every part and removes the folder without waiting', async () => {
  const base = tmpBase();
  try {
    let server!: PrivateAudioServer;
    const spawned = fakeSpawn({ onSpawn: (f) => f === 'pipewire' && fs.writeFileSync(path.join(server.dir, 'run', 'pipewire-0'), '') });
    server = makeServer(base, spawned, fakePactl('43\tauto_null\tPipeWire\n'));
    await server.start();
    server.stopNow();
    assert.deepEqual(spawned.started.map((s) => s.kills), [['SIGKILL'], ['SIGKILL'], ['SIGKILL']]);
    assert.equal(fs.existsSync(server.dir), false);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

// A shell script named like one of the server's programs, which waits for a minute in a child `sleep`.
// The sweep matches the process name (/proc comm). A script keeps its file name there because the shell
// does not exec, so the name does not depend on the runtime (a Node script's name changed on Node 24 in CI).
function namedSleep(base: string, name: string): string {
  const file = path.join(base, 'bin', name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, '#!/bin/sh\nsleep 60\nwait\n', { mode: 0o755 });
  return file;
}

// Real processes standing in for a runner and its sound server.
async function fakeRunner(base: string, name: string, started: ChildProcess[]) {
  const dir = path.join(base, name);
  fs.mkdirSync(path.join(dir, 'run'), { recursive: true });
  const sleep = async (command: string, env: NodeJS.ProcessEnv) => {
    const child = spawn(command, ['60'], { env: { PATH: process.env.PATH, ...env }, stdio: 'ignore' });
    started.push(child);
    await once(child, 'spawn');
    return child;
  };
  const runner = await sleep('sleep', {});
  const part = await sleep(namedSleep(base, 'pipewire'), { PIPEWIRE_RUNTIME_DIR: path.join(dir, 'run') });
  // The sweep only ends processes with this name; fail here with the reason, not after a timeout.
  assert.equal(fs.readFileSync(`/proc/${part.pid}/comm`, 'utf8').trim(), 'pipewire', 'the stand-in is named as the server\'s program');
  fs.writeFileSync(path.join(dir, 'owner'), ownerRecord(runner.pid as number));
  fs.writeFileSync(path.join(dir, 'pids'), `${part.pid}\n`);
  return { dir, runner, part };
}

async function kill(child: ChildProcess) {
  const exit = once(child, 'exit');
  child.kill('SIGKILL');
  await exit;
}

test('a new runner clears up after a killed one and leaves a live one alone', async () => {
  const base = tmpBase();
  const started: ChildProcess[] = [];
  try {
    const killed = await fakeRunner(base, 'phaud-AAAAAA', started);
    const live = await fakeRunner(base, 'phaud-BBBBBB', started);
    // A pid that was reused by something else of the user's must not be killed.
    const bystander = spawn('sleep', ['60'], { stdio: 'ignore' });
    started.push(bystander);
    await once(bystander, 'spawn');
    fs.appendFileSync(path.join(killed.dir, 'pids'), `${bystander.pid}\n`);
    await kill(killed.runner);

    const partGone = once(killed.part, 'exit');
    let server!: PrivateAudioServer;
    const spawned = fakeSpawn({ onSpawn: (f) => f === 'pipewire' && fs.writeFileSync(path.join(server.dir, 'run', 'pipewire-0'), '') });
    server = makeServer(base, spawned, fakePactl('43\tauto_null\tPipeWire\n'));
    await server.start();
    await partGone;
    assert.equal(fs.existsSync(killed.dir), false, 'the killed runner\'s folder is removed');
    assert.ok(fs.existsSync(live.dir) && fs.existsSync(server.dir), 'live runners keep their folders');
    assert.equal(live.part.exitCode ?? live.part.signalCode, null, 'the live runner keeps its server');
    assert.equal(bystander.exitCode ?? bystander.signalCode, null, 'a reused pid is not killed');
    await server.stop();
    assert.ok(fs.existsSync(live.dir), 'stopping removes only its own folder');
  } finally {
    for (const child of started) child.kill('SIGKILL');
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('a dead runner\'s folder ends only the three server programs, not a stray process of its own', async () => {
  const base = tmpBase();
  const started: ChildProcess[] = [];
  try {
    const { dir, runner, part } = await fakeRunner(base, 'phaud-DDDDDD', started);
    // Same folder in its environment, but not one of the server's programs.
    const stray = spawn('sleep', ['60'], { env: { PATH: process.env.PATH, PIPEWIRE_RUNTIME_DIR: path.join(dir, 'run') }, stdio: 'ignore' });
    started.push(stray);
    await once(stray, 'spawn');
    fs.appendFileSync(path.join(dir, 'pids'), `${stray.pid}\n`);
    await kill(runner);
    const partGone = once(part, 'exit');
    assert.deepEqual(removeStaleServers(base), [dir]);
    await partGone;
    assert.equal(stray.exitCode ?? stray.signalCode, null, 'a process not named as one of the server programs is left running');
  } finally {
    for (const child of started) child.kill('SIGKILL');
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('a folder whose runner can\'t be judged is left alone', async () => {
  const base = tmpBase();
  const started: ChildProcess[] = [];
  try {
    const { dir, runner } = await fakeRunner(base, 'phaud-CCCCCC', started);
    const owner = path.join(dir, 'owner');
    const record = ownerRecord(runner.pid as number);
    await kill(runner);
    for (const text of ['', record.trimEnd(), '123 null pid:[1]\n', record.replace(/pid:\[\d+\]/, 'pid:[1]')]) {
      fs.writeFileSync(owner, text);
      assert.deepEqual(removeStaleServers(base), [], `owner ${JSON.stringify(text)}`);
    }
    fs.rmSync(owner);
    assert.deepEqual(removeStaleServers(base), [], 'no owner file');
    // The same process id with another start time is a different process.
    fs.writeFileSync(owner, ownerRecord(process.pid).replace(/^(\d+) \d+/, '$1 1'));
    assert.deepEqual(removeStaleServers(base), [dir]);
    assert.deepEqual(removeStaleServers(path.join(base, 'missing')), []);
  } finally {
    for (const child of started) child.kill('SIGKILL');
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('the server parts are started so they die with the runner', () => {
  assert.deepEqual(dieWithRunner('pipewire', ['-x'], true), ['setpriv', ['--pdeathsig', 'KILL', '--', 'pipewire', '-x']]);
  assert.deepEqual(dieWithRunner('pipewire', ['-x'], false), ['pipewire', ['-x']]);
});

test('a sink that turns up after start is reported once', async () => {
  const base = tmpBase();
  const reasons: string[] = [];
  let listing = '1\tauto_null\n2\tplayhall_openbor_99\n';
  const server = makeServer(base, fakeSpawn(), async () => listing, { onFail: (r: string) => reasons.push(r), sinkCheckMs: 5 });
  const wait = () => new Promise((resolve) => setTimeout(resolve, 40));
  try {
    server.watchSinks(['playhall_openbor_99']);
    await wait();
    assert.deepEqual(reasons, []);
    listing += '3\talsa_output.speakers\n';
    await wait();
    assert.equal(reasons.length, 1);
    assert.match(reasons[0], /alsa_output\.speakers/);
  } finally {
    await server.stop();
    fs.rmSync(base, { recursive: true, force: true });
  }
});
