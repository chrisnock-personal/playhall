// OpenBOR spike (phase 3, #7): builds the commands for the virtual display,
// the engine and key injection. Nothing here runs a process; run-spike.ts does.
// Off unless PLAYHALL_OPENBOR_SPIKE=1, and it isn't wired into the server.

export const SPIKE_FLAG = 'PLAYHALL_OPENBOR_SPIKE';

export interface SpikeConfig {
  display: string; // X display number for Xvfb, e.g. ":99"
  width: number;
  height: number;
  engineBin: string; // path to a local OpenBOR Linux build (not in the repo)
  engineArgs: string[]; // extra arguments the engine needs; confirm against a real build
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
  };
}

export interface Command {
  file: string;
  args: string[];
  env?: Record<string, string>;
}

export function xvfbCommand(config: Pick<SpikeConfig, 'display' | 'width' | 'height'>): Command {
  return {
    file: 'Xvfb',
    args: [config.display, '-screen', '0', `${config.width}x${config.height}x24`, '-nolisten', 'tcp'],
  };
}

export function engineCommand(config: SpikeConfig): Command {
  return { file: config.engineBin, args: config.engineArgs, env: { DISPLAY: config.display, SDL_AUDIODRIVER: 'dummy' } };
}

// xdotool sends a key press or release to the virtual display only.
export function keyCommand(display: string, key: string, down: boolean): Command {
  return { file: 'xdotool', args: [down ? 'keydown' : 'keyup', '--', key], env: { DISPLAY: display } };
}
