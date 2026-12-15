import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_STREAM, captureCommand, captureForSpike } from './stream';

const MONITOR = 'playhall_openbor_99.monitor';
const base = { ...DEFAULT_STREAM, display: ':99', audioDevice: MONITOR };

test('the capture reads the virtual screen and sends H.264 and Opus over localhost', () => {
  const command = captureCommand(base, 640, 480);
  assert.equal(command.file, 'gst-launch-1.0');
  const args = command.args.join(' ');
  assert.match(args, /ximagesrc display-name=:99 use-damage=false/);
  assert.match(args, /video\/x-raw,width=640,height=480,framerate=60\/1/);
  assert.match(args, /openh264enc bitrate=1500000/);
  assert.match(args, /rtph264pay config-interval=1 pt=96 ! queue ! udpsink host=127\.0\.0\.1 port=5004/);
  assert.match(
    args,
    /pulsesrc device=playhall_openbor_99\.monitor ! audioconvert ! audioresample ! audio\/x-raw,rate=48000,channels=2 ! opusenc ! rtpopuspay pt=97 ! queue ! udpsink host=127\.0\.0\.1 port=5006/,
  );
});

test('the audio is read from the named sink monitor, never a bare pulsesrc', () => {
  const { args } = captureCommand(base, 640, 480);
  assert.ok(args.includes(`device=${MONITOR}`));
  assert.ok(!args.includes('pulsesrc !'), 'pulsesrc with no device would take the default input');
});

test('each element and property is its own argument, so nothing is split on spaces', () => {
  const { args } = captureCommand(base, 320, 240);
  assert.ok(args.includes('display-name=:99'));
  assert.ok(args.includes('bitrate=1500000'));
  assert.ok(args.includes('-e'), 'EOS is sent on Ctrl-C so the file ends cleanly');
});

test('audio capture is refused without a sink monitor, and never falls back to the default input', () => {
  const noDevice = { ...base, audioDevice: '' };
  assert.throws(() => captureCommand(noDevice, 640, 480), /sink monitor.*default input/);
  const missing = { ...base, audioDevice: undefined as unknown as string };
  assert.throws(() => captureCommand(missing, 640, 480), /Refusing to capture the default input/);
});

test('a source that is not a sink monitor is refused, so a microphone cannot be named', () => {
  assert.throws(() => captureCommand({ ...base, audioDevice: 'alsa_input.pci-0000_00_1f.3.analog-stereo' }, 640, 480), /must be a sink monitor/);
  assert.throws(() => captureCommand({ ...base, audioDevice: 'x ! fakesink.monitor' }, 640, 480), /must be a sink monitor/);
  assert.throws(() => captureCommand({ ...base, audioDevice: 'x;rm.monitor' }, 640, 480), /must be a sink monitor/);
});

test('out-of-range settings are refused', () => {
  assert.throws(() => captureCommand({ ...base, fps: 0 }, 640, 480), /fps/);
  assert.throws(() => captureCommand({ ...base, fps: 61 }, 640, 480), /fps/);
  assert.throws(() => captureCommand({ ...base, videoKbps: 100 }, 640, 480), /videoKbps/);
  assert.throws(() => captureCommand({ ...base, videoPort: 80 }, 640, 480), /whole numbers from 1024/);
  assert.throws(() => captureCommand({ ...base, audioPort: 5004 }, 640, 480), /different ports/);
});

test('the spike screen is captured at its own size, with its sink monitor', () => {
  const command = captureForSpike({ display: ':98', width: 960, height: 540 }, 'playhall_openbor_98.monitor');
  assert.ok(command.args.includes('display-name=:98'));
  assert.ok(command.args.includes('device=playhall_openbor_98.monitor'));
  assert.ok(command.args.some((arg) => arg.startsWith('video/x-raw,width=960,height=540')));
  assert.throws(() => captureForSpike({ display: ':98', width: 960, height: 540 }, ''), /sink monitor/);
});
