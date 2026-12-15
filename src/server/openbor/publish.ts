// OpenBOR spike (phase 3, #7): the settings and input rules for sending the
// game into a Playhall room through LiveKit. publisher.ts does the sending.
//
// Off by default: OPENBOR_LIVEKIT=1 (with OPENBOR_STREAM=1) turns it on for
// the manual runner. Not wired into the server: the runner gets the room and
// the seats from env, and signs its own LiveKit token with the same key and
// secret as Playhall.
//
// Input: each player sends {"buttons":[...]} as LiveKit data on the topic
// below. The player slot comes from who sent it (OPENBOR_SEATS), never from
// the message, so nobody can press another player's keys.

import { mediaConfigFromEnv, CAMERA_PREFIX, GAME_PREFIX, type MediaConfig } from '../media';
import { isPlayerSlot, parsePlayerInput, type PlayerInput, type PlayerSlot } from './keymap';

export const LIVEKIT_FLAG = 'OPENBOR_LIVEKIT';
export const INPUT_TOPIC = 'openbor-input';
/** A button message is a few dozen bytes; anything much bigger isn't one. */
export const MAX_INPUT_BYTES = 256;

export interface PublishConfig {
  media: MediaConfig;
  /** Where the runner connects: LIVEKIT_URL as a WebSocket URL. */
  wsUrl: string;
  /** The Playhall room code: the game goes to CODE:table. */
  code: string;
  /** The runner's id (its display number), so the identity is openbor:<id>. */
  runner: string;
  /** LiveKit identity (a Playhall user id) -> player slot. */
  seats: Map<string, PlayerSlot>;
  fps: number;
}

export function livekitEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[LIVEKIT_FLAG] === '1';
}

/** Parses "1=<identity>,2=<identity>": up to four seats, each slot and
 *  identity once. Returns a reason string when it's not valid. */
export function parseSeats(text: string | undefined): Map<string, PlayerSlot> | string {
  const seats = new Map<string, PlayerSlot>();
  if (!text) return seats;
  const used = new Set<number>();
  for (const part of text.split(',').map((s) => s.trim()).filter(Boolean)) {
    const match = /^([1-4])=(.+)$/.exec(part);
    if (!match) return `OPENBOR_SEATS: "${part}" isn't slot=identity (slot 1-4).`;
    const slot = Number(match[1]);
    const identity = match[2].trim();
    if (!isPlayerSlot(slot)) return `OPENBOR_SEATS: slot ${match[1]} isn't 1-4.`;
    if (!/^[A-Za-z0-9_.:@-]{1,128}$/.test(identity)) return `OPENBOR_SEATS: slot ${slot} has an identity with characters LiveKit ids don't use.`;
    if (identity.startsWith(GAME_PREFIX) || identity.startsWith(CAMERA_PREFIX)) return `OPENBOR_SEATS: slot ${slot} is a device, not a player.`;
    if (used.has(slot)) return `OPENBOR_SEATS: slot ${slot} is given twice.`;
    if (seats.has(identity)) return `OPENBOR_SEATS: ${identity} has two slots.`;
    used.add(slot);
    seats.set(identity, slot);
  }
  return seats;
}

/** http(s)://host -> ws(s)://host (Playhall's LIVEKIT_URL is the HTTP form). */
export function toWsUrl(url: string): string {
  return url.replace(/^http(s?):\/\//i, 'ws$1://');
}

/** Reads the publisher's settings; returns a reason string when one is missing or wrong. */
export function publishConfigFromEnv(display: string, env: NodeJS.ProcessEnv = process.env): PublishConfig | string {
  if (!livekitEnabled(env)) return `Set ${LIVEKIT_FLAG}=1 to send the game into a room.`;
  let media: MediaConfig | null;
  try {
    media = mediaConfigFromEnv(env);
  } catch (err) {
    return (err as Error).message;
  }
  if (!media) return 'Set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET (the same as the Playhall server).';
  const code = env.OPENBOR_ROOM ?? '';
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(code)) return 'Set OPENBOR_ROOM to the Playhall room code.';
  const runner = display.replace(/^:/, '').replace(/\.\d+$/, '');
  if (!/^\d{1,4}$/.test(runner)) return `The display ${display} isn't of the form :N.`;
  const seats = parseSeats(env.OPENBOR_SEATS);
  if (typeof seats === 'string') return seats;
  const fps = Number(env.OPENBOR_FPS ?? 60);
  if (!Number.isInteger(fps) || fps < 1 || fps > 60) return 'OPENBOR_FPS must be a whole number from 1 to 60.';
  return { media, wsUrl: toWsUrl(media.url), code, runner, seats, fps };
}

/** One player's data message -> their input, or null to ignore it: unknown
 *  sender, wrong topic, too big, not JSON, or unknown buttons. Any "slot" in
 *  the message is ignored; the sender's seat decides. */
export function inputFromData(
  seats: ReadonlyMap<string, PlayerSlot>,
  sender: string | undefined,
  topic: string | undefined,
  payload: Uint8Array,
): PlayerInput | null {
  if (topic !== INPUT_TOPIC || !sender) return null;
  const slot = seats.get(sender);
  if (!slot || payload.byteLength > MAX_INPUT_BYTES) return null;
  let message: unknown;
  try {
    message = JSON.parse(Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength).toString('utf8'));
  } catch {
    return null;
  }
  if (!message || typeof message !== 'object') return null;
  return parsePlayerInput({ slot, buttons: (message as { buttons?: unknown }).buttons });
}
