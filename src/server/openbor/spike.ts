// OpenBOR spike (phase 3, #7): builds the commands for the virtual display,
// the engine and key injection. Nothing here runs a process; run-spike.ts does.
// Off unless PLAYHALL_OPENBOR_SPIKE=1, and it isn't wired into the server.

import os from 'node:os';
import path from 'node:path';
import { appNameFor, pulseServerAddress } from './audio';

export const SPIKE_FLAG = 'PLAYHALL_OPENBOR_SPIKE';

// The engine looks for ./Paks, ./Saves and ./Logs relative to where it starts,
// so it runs from its own game directory, never from the repo.
export const GAME_DIRS = ['Paks', 'Saves', 'Logs'] as const;
export const SAVE_FILE = path.join('Saves', 'bor.cfg');

export interface SpikeConfig {
  display: string; // X display number for Xvfb, e.g. ":99"
  width: number;
  height: number;
  engineBin: string; // path to a local OpenBOR Linux build (not in the repo)
  engineArgs: string[]; // the 7533 build needs none; kept for other builds
  gameDir: string; // the engine's working directory: holds Paks/ (mods) and Saves/
}

export function spikeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[SPIKE_FLAG] === '1';
}

// Reads the config from env; returns a reason string when something is missing.
export function spikeConfigFromEnv(env: NodeJS.ProcessEnv = process.env): SpikeConfig | string {
  if (!spikeEnabled(env)) return `Set ${SPIKE_FLAG}=1 to run the OpenBOR spike.`;
  const engineBin = env.OPENBOR_BIN;
  if (!engineBin) return 'Set OPENBOR_BIN to a local OpenBOR Linux build.';
  const width = Number(env.OPENBOR_WIDTH ?? 640);
  const height = Number(env.OPENBOR_HEIGHT ?? 480);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 320 || height < 240 || width > 1920 || height > 1080) {
    return 'OPENBOR_WIDTH and OPENBOR_HEIGHT must be whole numbers from 320x240 to 1920x1080.';
  }
  return {
    display: env.OPENBOR_DISPLAY ?? ':99',
    width,
    height,
    engineBin,
    engineArgs: env.OPENBOR_ARGS ? env.OPENBOR_ARGS.split(' ').filter(Boolean) : [],
    gameDir: path.resolve(env.OPENBOR_GAME_DIR ?? path.join(os.tmpdir(), 'playhall-openbor-spike')),
  };
}

export interface Command {
  file: string;
  args: string[];
  env?: Record<string, string>;
  // Variables to remove from the inherited environment (env only adds or replaces).
  unsetEnv?: string[];
  cwd?: string;
}

// The environment a child gets: the parent's, minus unsetEnv, plus env.
export function childEnv(command: Command, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...base };
  for (const name of command.unsetEnv ?? []) delete out[name];
  return { ...out, ...command.env };
}

// On a Wayland desktop SDL picks Wayland over X11 and opens the engine's window
// (and its sound) on the real desktop instead of drawing into the runner's Xvfb.
// So the engine is forced onto X11 and cannot see the Wayland socket.
export const WAYLAND_VARS = ['WAYLAND_DISPLAY', 'WAYLAND_SOCKET'];

export function xvfbCommand(config: Pick<SpikeConfig, 'display' | 'width' | 'height'>): Command {
  return {
    file: 'Xvfb',
    args: [config.display, '-screen', '0', `${config.width}x${config.height}x24`, '-nolisten', 'tcp'],
  };
}

// With an audio sink the engine plays its sound into it (PULSE_SINK picks the
// sink for SDL's PulseAudio driver). Without one it stays silent on the dummy driver.
// The app name is one per runner: the sound server remembers which sink an app's
// stream went to by app name, so a shared name would send the next engine onto
// another runner's sink. SDL takes the name from SDL_AUDIO_DEVICE_APP_NAME; the
// PulseAudio client library reads PULSE_PROP as a fallback.
// With a server (the runner's own, audio-server.ts) the engine connects to that
// sound server only, so its first stream starts on the runner's sink.
export function engineAudioEnv(sink?: string, server?: string): Record<string, string> {
  if (!sink) return { SDL_AUDIODRIVER: 'dummy' };
  const appName = appNameFor(sink);
  return {
    SDL_AUDIODRIVER: 'pulseaudio',
    ...(server ? { PULSE_SERVER: pulseServerAddress(server) } : {}),
    PULSE_SINK: sink,
    SDL_AUDIO_DEVICE_APP_NAME: appName,
    PULSE_PROP: `application.name=${appName}`,
  };
}

export function engineCommand(config: SpikeConfig, sink?: string, server?: string): Command {
  return {
    file: config.engineBin,
    args: config.engineArgs,
    env: { DISPLAY: config.display, SDL_VIDEODRIVER: 'x11', ...engineAudioEnv(sink, server) },
    unsetEnv: WAYLAND_VARS,
    cwd: config.gameDir,
  };
}

// xdotool sends a key press or release to the virtual display only.
export function keyCommand(display: string, key: string, down: boolean): Command {
  return { file: 'xdotool', args: [down ? 'keydown' : 'keyup', '--', key], env: { DISPLAY: display } };
}
