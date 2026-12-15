// OpenBOR keeps its settings in Saves/bor.cfg: a fixed-size binary record
// (C struct, written with fwrite). The spike sets the four players' keys by
// patching that record, so no one has to click through the engine's menus.
// Pure byte work here; run-spike.ts reads and writes the file.
//
// Layout from the 7533 Linux build (v4.0): 10 ints (version, gamma, brightness,
// volume..., window position), then keys[4][13] as 32-bit ints, each an SDL scancode.
// The build's record is 324 bytes. Only the keys we set are changed (plus any
// other engine button that held one of those keys, which is cleared); the rest
// of the file (the engine's own settings) is kept as it was.

import { DEFAULT_KEYMAP, PLAYER_SLOTS, SDID_BY_BUTTON, BUTTONS, scancodeOf, type Button, type PlayerSlot } from './keymap';

// compatibleversion the 7533 build writes at offset 0. The master source says
// 0x00033749; a file with any other value is refused rather than patched.
export const SAVE_VERSION = 0x00033748;
export const SAVE_SIZE = 324;
const KEYS_OFFSET = 40;
const BUTTON_SLOTS_PER_PLAYER = 13;
// SDL_SCANCODE_UNKNOWN: no key. The engine itself writes it for P1 escape.
export const UNBOUND = 0;

// Byte offset of the scancode for one player's engine button (SDID index).
export function keyOffset(slot: PlayerSlot, sdid: number): number {
  return KEYS_OFFSET + ((slot - 1) * BUTTON_SLOTS_PER_PLAYER + sdid) * 4;
}

// Returns a copy of an engine-written settings file with our key bindings set.
export function withBindings(template: Buffer, keymap: Record<PlayerSlot, Record<Button, string>> = DEFAULT_KEYMAP): Buffer {
  if (template.length !== SAVE_SIZE) {
    throw new Error(`Saves/bor.cfg is ${template.length} bytes; expected ${SAVE_SIZE} from this OpenBOR build.`);
  }
  if (template.readInt32LE(0) !== SAVE_VERSION) {
    throw new Error('Saves/bor.cfg is from a different OpenBOR version; run the engine once with this build to make a new one.');
  }
  const out = Buffer.from(template);
  const bound = new Set<number>();
  for (const slot of PLAYER_SLOTS) {
    for (const button of BUTTONS) {
      const code = scancodeOf(keymap[slot][button]);
      bound.add(code);
      out.writeInt32LE(code, keyOffset(slot, SDID_BY_BUTTON[button]));
    }
  }
  // An engine button we don't map can still hold one of our keys: the engine's
  // own P1 defaults put attack3 on Z and attack4 on X. Pressing X then sends
  // jump and attack4 together, and the engine's menu ignores a mix of buttons,
  // so P1 could not use the menu. Those engine buttons are cleared instead.
  const ours = new Set(Object.values(SDID_BY_BUTTON));
  for (const slot of PLAYER_SLOTS) {
    for (let sdid = 0; sdid < BUTTON_SLOTS_PER_PLAYER; sdid++) {
      if (ours.has(sdid)) continue;
      const at = keyOffset(slot, sdid);
      if (bound.has(out.readInt32LE(at))) out.writeInt32LE(UNBOUND, at);
    }
  }
  return out;
}
