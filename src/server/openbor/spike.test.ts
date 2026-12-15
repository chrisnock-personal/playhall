import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { spikeEnabled, spikeConfigFromEnv, xvfbCommand, engineCommand, keyCommand, childEnv, GAME_DIRS, SAVE_FILE } from './spike';

test('the OpenBOR spike is off unless the flag is set', () => {
  assert.equal(spikeEnabled({}), false);
  assert.equal(spikeEnabled({ PLAYHALL_OPENBOR_SPIKE: '0' }), false);
  assert.equal(spikeEnabled({ PLAYHALL_OPENBOR_SPIKE: 'true' }), false);
  assert.equal(spikeEnabled({ PLAYHALL_OPENBOR_SPIKE: '1' }), true);
  assert.match(String(spikeConfigFromEnv({})), /Set PLAYHALL_OPENBOR_SPIKE=1/);
});

test('the spike needs an engine path and sane screen sizes', () => {
  const base = { PLAYHALL_OPENBOR_SPIKE: '1' };
  assert.match(String(spikeConfigFromEnv(base)), /OPENBOR_BIN/);
  assert.match(String(spikeConfigFromEnv({ ...base, OPENBOR_BIN: '/opt/openbor', OPENBOR_WIDTH: '100' })), /whole numbers/);
  assert.match(String(spikeConfigFromEnv({ ...base, OPENBOR_BIN: '/opt/openbor', OPENBOR_HEIGHT: '1.5' })), /whole numbers/);
  const config = spikeConfigFromEnv({ ...base, OPENBOR_BIN: '/opt/openbor', OPENBOR_ARGS: '-v  -x' });
  assert.deepEqual(config, {
    display: ':99',
    width: 640,
    height: 480,
    engineBin: '/opt/openbor',
    engineArgs: ['-v', '-x'],
    gameDir: path.join(os.tmpdir(), 'playhall-openbor-spike'),
  });
});

test('the engine runs from its own game folder, not the repo', () => {
  const base = { PLAYHALL_OPENBOR_SPIKE: '1', OPENBOR_BIN: '/opt/openbor' };
  const config = spikeConfigFromEnv({ ...base, OPENBOR_GAME_DIR: 'games/test' });
  assert.equal(typeof config, 'object');
  assert.equal((config as { gameDir: string }).gameDir, path.resolve('games/test'));
  assert.deepEqual([...GAME_DIRS], ['Paks', 'Saves', 'Logs']);
  assert.equal(SAVE_FILE, path.join('Saves', 'bor.cfg'));
});

test('commands never go through a shell and target the virtual display', () => {
  const config = { display: ':99', width: 640, height: 480, engineBin: '/opt/openbor', engineArgs: [], gameDir: '/tmp/game' };
  assert.deepEqual(xvfbCommand(config), {
    file: 'Xvfb',
    args: [':99', '-screen', '0', '640x480x24', '-nolisten', 'tcp'],
  });
  assert.equal(engineCommand(config).env?.DISPLAY, ':99');
  assert.equal(engineCommand(config).cwd, '/tmp/game');
  assert.deepEqual(keyCommand(':99', 'Up', true), { file: 'xdotool', args: ['keydown', '--', 'Up'], env: { DISPLAY: ':99' } });
  assert.deepEqual(keyCommand(':99', '-x', false).args, ['keyup', '--', '-x'], 'a key name starting with - stays a key');
});

test('with an audio sink the engine plays into it; without one it stays on the silent driver', () => {
  const config = { display: ':99', width: 640, height: 480, engineBin: '/opt/openbor', engineArgs: [], gameDir: '/tmp/game' };
  const withSink = engineCommand(config, 'playhall_openbor_99').env;
  assert.deepEqual(withSink, {
    DISPLAY: ':99',
    SDL_VIDEODRIVER: 'x11',
    SDL_AUDIODRIVER: 'pulseaudio',
    PULSE_SINK: 'playhall_openbor_99',
    SDL_AUDIO_DEVICE_APP_NAME: 'playhall-openbor-99',
    PULSE_PROP: 'application.name=playhall-openbor-99',
  });
  const silent = engineCommand(config).env;
  assert.deepEqual(silent, { DISPLAY: ':99', SDL_VIDEODRIVER: 'x11', SDL_AUDIODRIVER: 'dummy' });
});

test('each runner\'s engine announces its own app name, so the sound server\'s memory never points one at another\'s sink', () => {
  const config = { display: ':99', width: 640, height: 480, engineBin: '/opt/openbor', engineArgs: [], gameDir: '/tmp/game' };
  const one = engineCommand(config, 'playhall_openbor_1').env;
  const two = engineCommand(config, 'playhall_openbor_2').env;
  assert.notEqual(one?.SDL_AUDIO_DEVICE_APP_NAME, two?.SDL_AUDIO_DEVICE_APP_NAME);
  assert.notEqual(one?.PULSE_PROP, two?.PULSE_PROP);
  assert.equal(engineCommand(config).env?.SDL_AUDIO_DEVICE_APP_NAME, undefined, 'no sink, no app name');
});

test('the engine is forced onto X11 on the runner display and never sees Wayland', () => {
  const config = { display: ':142', width: 640, height: 480, engineBin: '/opt/openbor', engineArgs: [], gameDir: '/tmp/game' };
  for (const sink of [undefined, 'playhall_openbor_142']) {
    const command = engineCommand(config, sink);
    // A Wayland desktop, as on the laptop: its display and the engine's inherited DISPLAY point at the real screen.
    const inherited = {
      WAYLAND_DISPLAY: 'wayland-0',
      WAYLAND_SOCKET: '7',
      DISPLAY: ':0',
      XDG_SESSION_TYPE: 'wayland',
      PATH: '/usr/bin',
    };
    const env = childEnv(command, inherited);
    assert.equal(env.WAYLAND_DISPLAY, undefined, 'the Wayland display is dropped');
    assert.equal('WAYLAND_DISPLAY' in env, false, 'dropped, not set to an empty value');
    assert.equal(env.WAYLAND_SOCKET, undefined);
    assert.equal(env.DISPLAY, ':142', "the runner's Xvfb display, not the desktop's");
    assert.equal(env.SDL_VIDEODRIVER, 'x11');
    assert.equal(env.PATH, '/usr/bin', 'the rest of the environment is kept');
  }
});

test('childEnv leaves the parent environment alone and lets env win', () => {
  const base = { A: '1', B: '2' };
  const out = childEnv({ file: 'x', args: [], env: { B: '3' }, unsetEnv: ['A'] }, base);
  assert.deepEqual(out, { B: '3' });
  assert.deepEqual(base, { A: '1', B: '2' });
});

test('with the runner\'s own sound server the engine connects to it, so its first stream starts on the runner\'s sink', () => {
  const config = { display: ':99', width: 640, height: 480, engineBin: '/opt/openbor', engineArgs: [], gameDir: '/tmp/game' };
  const server = 'unix:/tmp/phaud-abc/run/pulse/native';
  const command = engineCommand(config, 'playhall_openbor_99', server);
  assert.equal(command.env?.PULSE_SERVER, server);
  assert.equal(command.env?.SDL_AUDIODRIVER, 'pulseaudio');
  assert.equal(engineCommand(config, 'playhall_openbor_99').env?.PULSE_SERVER, undefined, 'the host\'s server is the default');
  assert.equal(engineCommand(config, undefined, server).env?.PULSE_SERVER, undefined, 'no sink, no sound: silent driver, nothing to connect');
  assert.throws(() => engineCommand(config, 'playhall_openbor_99', 'tcp:somewhere'), /unix:\/path/);
  // The child's environment: the user's own PULSE_SERVER is replaced, not kept.
  const env = childEnv(command, { PULSE_SERVER: 'unix:/run/user/1000/pulse/native', PATH: '/usr/bin' });
  assert.equal(env.PULSE_SERVER, server);
});
