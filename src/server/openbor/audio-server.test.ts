import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import {
  PrivateAudioServer,
  audioModeFromEnv,
  pulseServerFor,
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
    assert.equal(fs.readFileSync(path.join(server.dir, 'pids'), 'utf8'), '1001\n1002\n1003\n', 'the pids are written down for a manual clean-up');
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
