// OpenBOR spike (phase 3, #7): the GStreamer capture and encode step for the
// game's picture and sound. It sends RTP (H.264 video, Opus audio) over
// localhost UDP. The sound is read from the runner's own audio sink (its
// .monitor, see audio.ts), never from the default input (usually the microphone).
// Not published to LiveKit yet, and not wired into the server: the LiveKit
// publisher is the next step and will read these ports.

import type { Command, SpikeConfig } from './spike';

export interface StreamConfig {
  display: string; // the Xvfb display to capture, e.g. ":99"
  fps: number; // 1-60
  videoKbps: number; // H.264 target bitrate, 200-8000
  videoPort: number; // localhost UDP port for the RTP video
  audioPort: number; // localhost UDP port for the RTP audio
  // The runner's sink monitor, e.g. playhall_openbor_99.monitor. Required:
  // audio is never taken from the default input.
  audioDevice: string;
}

export const DEFAULT_STREAM: Omit<StreamConfig, 'display' | 'audioDevice'> = {
  fps: 60,
  videoKbps: 1500,
  videoPort: 5004,
  audioPort: 5006,
};

const DEVICE_NAME = /^[A-Za-z0-9._:-]+\.monitor$/;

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
  return { file: 'gst-launch-1.0', args: ['-e', ...video, ...audio] };
}

// The capture is for the screen the engine draws on, so it uses the spike's size.
// audioDevice is the runner's sink monitor; captureCommand refuses a missing one.
export function captureForSpike(
  spike: Pick<SpikeConfig, 'display' | 'width' | 'height'>,
  audioDevice: string,
  stream: Omit<StreamConfig, 'display' | 'audioDevice'> = DEFAULT_STREAM,
): Command {
  return captureCommand({ ...stream, display: spike.display, audioDevice }, spike.width, spike.height);
}
