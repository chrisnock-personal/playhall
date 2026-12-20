import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_STREAM, FrameCutter, RAW_AUDIO_FD, RAW_VIDEO_FD, captureCommand, captureForSpike, i420Size, rawCaptureCommand } from './stream';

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

const raw = { display: ':99', fps: 60, audioDevice: MONITOR };

test('the raw capture writes I420 pictures and 48 kHz stereo sound to two pipes, nothing to the network', () => {
  const command = rawCaptureCommand(raw, 640, 480);
  assert.equal(command.file, 'gst-launch-1.0');
  const args = command.args.join(' ');
  assert.match(args, /ximagesrc display-name=:99 use-damage=false ! video\/x-raw,width=640,height=480,framerate=60\/1 ! videoconvert/);
  assert.match(args, new RegExp(`video/x-raw,format=I420,width=640,height=480 ! queue max-size-buffers=2 leaky=downstream ! fdsink fd=${RAW_VIDEO_FD} sync=false`));
  assert.match(args, /pulsesrc device=playhall_openbor_99\.monitor buffer-time=40000 latency-time=10000/);
  assert.match(args, new RegExp(`audio/x-raw,format=S16LE,layout=interleaved,rate=48000,channels=2 ! queue ! fdsink fd=${RAW_AUDIO_FD} sync=false`));
  assert.doesNotMatch(args, /udpsink|tcp|rtp/);
  assert.notEqual(RAW_VIDEO_FD, RAW_AUDIO_FD);
  assert.ok(RAW_VIDEO_FD > 2 && RAW_AUDIO_FD > 2, 'not stdin, stdout or stderr');
});

test('the raw capture refuses bad sizes, frame rates and audio devices', () => {
  assert.throws(() => rawCaptureCommand({ ...raw, fps: 0 }, 640, 480), /fps/);
  assert.throws(() => rawCaptureCommand({ ...raw, fps: 61 }, 640, 480), /fps/);
  assert.throws(() => rawCaptureCommand(raw, 8, 480), /16x16/);
  assert.throws(() => rawCaptureCommand(raw, 3840, 2160), /1920x1080/);
  assert.throws(() => rawCaptureCommand(raw, 640.5, 480), /16x16/);
  assert.throws(() => rawCaptureCommand({ ...raw, audioDevice: '' }, 640, 480), /Refusing to capture the default input/);
  assert.throws(() => rawCaptureCommand({ ...raw, audioDevice: 'alsa_input.mic' }, 640, 480), /sink monitor/);
  assert.throws(() => rawCaptureCommand({ ...raw, audioDevice: 'x.monitor ! filesink location=/tmp/x' }, 640, 480), /sink monitor/);
});

test('an I420 frame is a full luma plane and two quarter chroma planes, rounded up', () => {
  assert.equal(i420Size(640, 480), 640 * 480 * 1.5);
  assert.equal(i420Size(17, 17), 17 * 17 + 2 * 9 * 9);
});

test('the frame cutter returns whole frames however the pipe splits the bytes', () => {
  const cutter = new FrameCutter(4);
  assert.deepEqual(cutter.push(Buffer.from([1, 2, 3])), []);
  const out = cutter.push(Buffer.from([4, 5, 6, 7, 8, 9, 10]));
  assert.deepEqual(out.map((f) => [...f]), [[1, 2, 3, 4], [5, 6, 7, 8]]);
  assert.deepEqual(cutter.push(Buffer.from([11, 12])).map((f) => [...f]), [[9, 10, 11, 12]]);
  assert.deepEqual(cutter.push(Buffer.alloc(0)), []);
  const later = cutter.push(Buffer.from([13, 14, 15, 16]));
  assert.deepEqual(later.map((f) => [...f]), [[13, 14, 15, 16]], 'nothing left over from before');
});

test('the frame cutter refuses a size that is not a positive whole number', () => {
  assert.throws(() => new FrameCutter(0), /positive whole number/);
  assert.throws(() => new FrameCutter(1.5), /positive whole number/);
});

test('the capture reads the sink from the runner\'s own sound server when it has one', () => {
  const server = 'unix:/tmp/phaud-abc/run/pulse/native';
  assert.equal(captureCommand(base, 640, 480).env, undefined, 'the host\'s server by default');
  assert.deepEqual(captureCommand({ ...base, pulseServer: server }, 640, 480).env, { PULSE_SERVER: server });
  assert.deepEqual(rawCaptureCommand({ display: ':99', fps: 30, audioDevice: MONITOR, pulseServer: server }, 640, 480).env, { PULSE_SERVER: server });
  assert.equal(rawCaptureCommand({ display: ':99', fps: 30, audioDevice: MONITOR }, 640, 480).env, undefined);
  assert.deepEqual(captureForSpike({ display: ':99', width: 640, height: 480 }, MONITOR, undefined, server).env, { PULSE_SERVER: server });
  assert.throws(() => captureCommand({ ...base, pulseServer: 'tcp:somewhere' }, 640, 480), /unix:\/path/);
});
