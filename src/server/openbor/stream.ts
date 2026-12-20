// OpenBOR spike (phase 3, #7): the GStreamer capture and encode step for the
// game's picture and sound. It sends RTP (H.264 video, Opus audio) over
// localhost UDP. The sound is read from the runner's own audio sink (its
// .monitor, see audio.ts), never from the default input (usually the microphone).
// rawCaptureCommand (below) is the other form: raw frames on pipes for the
// LiveKit publisher (publish.ts, OPENBOR_LIVEKIT=1). Not wired into the server.

import type { Command, SpikeConfig } from './spike';
import { pulseServerAddress } from './audio';

export interface StreamConfig {
  display: string; // the Xvfb display to capture, e.g. ":99"
  fps: number; // 1-60
  videoKbps: number; // H.264 target bitrate, 200-8000
  videoPort: number; // localhost UDP port for the RTP video
  audioPort: number; // localhost UDP port for the RTP audio
  // The runner's sink monitor, e.g. playhall_openbor_99.monitor. Required:
  // audio is never taken from the default input.
  audioDevice: string;
  // The sound server the sink lives on (audio-server.ts); unset is the host's.
  pulseServer?: string;
}

export const DEFAULT_STREAM: Omit<StreamConfig, 'display' | 'audioDevice'> = {
  fps: 60,
  videoKbps: 1500,
  videoPort: 5004,
  audioPort: 5006,
};

const DEVICE_NAME = /^[A-Za-z0-9._:-]+\.monitor$/;

// The capture reads the sink from the runner's own sound server when it has one.
function pulseEnv(server?: string): { env: Record<string, string> } | Record<string, never> {
  return server ? { env: { PULSE_SERVER: pulseServerAddress(server) } } : {};
}

// Builds the gst-launch-1.0 arguments as a list (no shell). Each chain is one
// token per element or property, so nothing is split on spaces.
export function captureCommand(config: StreamConfig, width: number, height: number): Command {
  if (!Number.isInteger(config.fps) || config.fps < 1 || config.fps > 60) throw new Error('fps must be a whole number from 1 to 60.');
  if (!Number.isInteger(config.videoKbps) || config.videoKbps < 200 || config.videoKbps > 8000) {
    throw new Error('videoKbps must be a whole number from 200 to 8000.');
  }
  for (const port of [config.videoPort, config.audioPort]) {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Ports must be whole numbers from 1024 to 65535.');
  }
  if (config.videoPort === config.audioPort) throw new Error('Video and audio need different ports.');
  // Refuse without a sink monitor rather than fall back to the default input.
  if (!config.audioDevice) {
    throw new Error('Audio capture needs the runner\'s sink monitor (e.g. playhall_openbor_99.monitor). Refusing to capture the default input.');
  }
  if (!DEVICE_NAME.test(config.audioDevice)) {
    throw new Error('audioDevice must be a sink monitor: a name ending in .monitor, with letters, digits and . _ : - only.');
  }
  const video = [
    'ximagesrc',
    `display-name=${config.display}`,
    'use-damage=false',
    '!',
    `video/x-raw,width=${width},height=${height},framerate=${config.fps}/1`,
    '!',
    'videoconvert',
    '!',
    'openh264enc',
    `bitrate=${config.videoKbps * 1000}`,
    '!',
    'rtph264pay',
    'config-interval=1',
    'pt=96',
    '!',
    'queue', // without a queue before the sink GStreamer warns about pipeline latency
    '!',
    'udpsink',
    'host=127.0.0.1',
    `port=${config.videoPort}`,
  ];
  const audio = [
    'pulsesrc',
    `device=${config.audioDevice}`,
    '!',
    'audioconvert',
    '!',
    'audioresample',
    '!',
    'audio/x-raw,rate=48000,channels=2',
    '!',
    'opusenc',
    '!',
    'rtpopuspay',
    'pt=97',
    '!',
    'queue',
    '!',
    'udpsink',
    'host=127.0.0.1',
    `port=${config.audioPort}`,
  ];
  return { file: 'gst-launch-1.0', args: ['-e', ...video, ...audio], ...pulseEnv(config.pulseServer) };
}

// ---- raw capture for the LiveKit publisher (publish.ts) ----------------
// LiveKit encodes the picture and sound itself, so the publisher wants raw
// frames: I420 video on file descriptor 3 and 48 kHz stereo 16-bit sound on
// file descriptor 4 of the gst-launch process (the spawner opens both as
// pipes). Stdout is left alone because gst-launch prints its status there.

export const RAW_VIDEO_FD = 3;
export const RAW_AUDIO_FD = 4;
export const RAW_AUDIO = { rate: 48000, channels: 2 } as const;

export interface RawCaptureConfig {
  display: string;
  fps: number; // 1-60
  audioDevice: string; // the runner's sink monitor, as for captureCommand
  pulseServer?: string; // as for captureCommand
}

/** Bytes in one I420 frame: a full-size luma plane and two quarter-size chroma planes. */
export function i420Size(width: number, height: number): number {
  return width * height + 2 * Math.ceil(width / 2) * Math.ceil(height / 2);
}

export function rawCaptureCommand(config: RawCaptureConfig, width: number, height: number): Command {
  if (!Number.isInteger(config.fps) || config.fps < 1 || config.fps > 60) throw new Error('fps must be a whole number from 1 to 60.');
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16 || width > 1920 || height > 1080) {
    throw new Error('The picture must be from 16x16 to 1920x1080.');
  }
  if (!config.audioDevice) {
    throw new Error('Audio capture needs the runner\'s sink monitor (e.g. playhall_openbor_99.monitor). Refusing to capture the default input.');
  }
  if (!DEVICE_NAME.test(config.audioDevice)) {
    throw new Error('audioDevice must be a sink monitor: a name ending in .monitor, with letters, digits and . _ : - only.');
  }
  const video = [
    'ximagesrc',
    `display-name=${config.display}`,
    'use-damage=false',
    '!',
    `video/x-raw,width=${width},height=${height},framerate=${config.fps}/1`,
    '!',
    'videoconvert',
    '!',
    `video/x-raw,format=I420,width=${width},height=${height}`,
    '!',
    'queue',
    'max-size-buffers=2',
    'leaky=downstream', // a slow reader drops old frames instead of adding delay
    '!',
    'fdsink',
    `fd=${RAW_VIDEO_FD}`,
    'sync=false',
  ];
  const audio = [
    'pulsesrc',
    `device=${config.audioDevice}`,
    'buffer-time=40000', // microseconds: keep the sound close to the picture
    'latency-time=10000',
    '!',
    'audioconvert',
    '!',
    'audioresample',
    '!',
    `audio/x-raw,format=S16LE,layout=interleaved,rate=${RAW_AUDIO.rate},channels=${RAW_AUDIO.channels}`,
    '!',
    'queue',
    '!',
    'fdsink',
    `fd=${RAW_AUDIO_FD}`,
    'sync=false',
  ];
  return { file: 'gst-launch-1.0', args: ['-q', '-e', ...video, ...audio], ...pulseEnv(config.pulseServer) };
}

/** Cuts a byte stream into fixed-size frames (pipes deliver arbitrary chunks). */
export class FrameCutter {
  private parts: Buffer[] = [];
  private held = 0;
  constructor(readonly size: number) {
    if (!Number.isInteger(size) || size <= 0) throw new Error('Frame size must be a positive whole number.');
  }

  /** Adds a chunk and returns every whole frame now complete, oldest first. */
  push(chunk: Buffer): Buffer[] {
    this.parts.push(chunk);
    this.held += chunk.length;
    if (this.held < this.size) return [];
    const all = Buffer.concat(this.parts, this.held);
    const frames: Buffer[] = [];
    let at = 0;
    for (; at + this.size <= all.length; at += this.size) frames.push(all.subarray(at, at + this.size));
    const rest = all.subarray(at);
    this.parts = rest.length ? [Buffer.from(rest)] : [];
    this.held = rest.length;
    return frames;
  }
}

// The capture is for the screen the engine draws on, so it uses the spike's size.
// audioDevice is the runner's sink monitor; captureCommand refuses a missing one.
export function captureForSpike(
  spike: Pick<SpikeConfig, 'display' | 'width' | 'height'>,
  audioDevice: string,
  stream: Omit<StreamConfig, 'display' | 'audioDevice'> = DEFAULT_STREAM,
  pulseServer?: string,
): Command {
  return captureCommand({ ...stream, display: spike.display, audioDevice, pulseServer }, spike.width, spike.height);
}
