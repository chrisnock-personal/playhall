import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_STREAM, captureCommand, captureForSpike } from './stream';

const base = { ...DEFAULT_STREAM, display: ':99' };

test('the capture reads the virtual screen and sends H.264 and Opus over localhost', () => {
  const command = captureCommand(base, 640, 480);
  assert.equal(command.file, 'gst-launch-1.0');
  const args = command.args.join(' ');
  assert.match(args, /ximagesrc display-name=:99 use-damage=false/);
  assert.match(args, /video\/x-raw,width=640,height=480,framerate=60\/1/);
  assert.match(args, /openh264enc bitrate=1500000/);
  assert.match(args, /rtph264pay config-interval=1 pt=96 ! queue ! udpsink host=127\.0\.0\.1 port=5004/);
  assert.match(args, /pulsesrc ! audioconvert ! audioresample ! audio\/x-raw,rate=48000,channels=2 ! opusenc ! rtpopuspay pt=97 ! queue ! udpsink host=127\.0\.0\.1 port=5006/);
});

test('each element and property is its own argument, so nothing is split on spaces', () => {
  const { args } = captureCommand(base, 320, 240);
  assert.ok(args.includes('display-name=:99'));
  assert.ok(args.includes('bitrate=1500000'));
  assert.ok(args.includes('-e'), 'EOS is sent on Ctrl-C so the file ends cleanly');
});

test('a named audio device is used when given, and must be a plain name', () => {
  const { args } = captureCommand({ ...base, audioDevice: 'alsa_output.null.monitor' }, 640, 480);
  assert.ok(args.includes('device=alsa_output.null.monitor'));
  assert.throws(() => captureCommand({ ...base, audioDevice: 'x ! fakesink' }, 640, 480), /may only contain/);
  assert.throws(() => captureCommand({ ...base, audioDevice: 'x;rm' }, 640, 480), /may only contain/);
});

test('out-of-range settings are refused', () => {
  assert.throws(() => captureCommand({ ...base, fps: 0 }, 640, 480), /fps/);
  assert.throws(() => captureCommand({ ...base, fps: 61 }, 640, 480), /fps/);
  assert.throws(() => captureCommand({ ...base, videoKbps: 100 }, 640, 480), /videoKbps/);
  assert.throws(() => captureCommand({ ...base, videoPort: 80 }, 640, 480), /whole numbers from 1024/);
  assert.throws(() => captureCommand({ ...base, audioPort: 5004 }, 640, 480), /different ports/);
});

test('the spike screen is captured at its own size', () => {
  const command = captureForSpike({ display: ':98', width: 960, height: 540 });
  assert.ok(command.args.includes('display-name=:98'));
  assert.ok(command.args.some((arg) => arg.startsWith('video/x-raw,width=960,height=540')));
});
