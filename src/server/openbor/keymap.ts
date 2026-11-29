// OpenBOR spike (phase 3, #7): which keyboard key each player's button is.
// Pure logic only: no processes, no network. The runner turns the key
// changes made here into xdotool calls against the virtual display.

export const PLAYER_SLOTS = [1, 2, 3, 4] as const;
export type PlayerSlot = (typeof PLAYER_SLOTS)[number];

export const BUTTONS = ['up', 'down', 'left', 'right', 'attack', 'jump', 'special', 'start'] as const;
export type Button = (typeof BUTTONS)[number];

// X keysym names. Each key must be bound to one player only, and the same
// bindings must be set in the OpenBOR config for the spike to work.
export const DEFAULT_KEYMAP: Record<PlayerSlot, Record<Button, string>> = {
  1: { up: 'Up', down: 'Down', left: 'Left', right: 'Right', attack: 'z', jump: 'x', special: 'c', start: 'Return' },
  2: { up: 'w', down: 's', left: 'a', right: 'd', attack: 'g', jump: 'h', special: 'b', start: 'y' },
  3: { up: 'KP_Up', down: 'KP_Down', left: 'KP_Left', right: 'KP_Right', attack: 'KP_0', jump: 'KP_Decimal', special: 'KP_Divide', start: 'KP_Enter' },
  4: { up: 'Home', down: 'End', left: 'Delete', right: 'Next', attack: 'Insert', jump: 'Pause', special: 'Print', start: 'Scroll_Lock' },
};

export function isPlayerSlot(value: unknown): value is PlayerSlot {
  return typeof value === 'number' && (PLAYER_SLOTS as readonly number[]).includes(value);
}

export function isButton(value: unknown): value is Button {
  return typeof value === 'string' && (BUTTONS as readonly string[]).includes(value);
}

export interface PlayerInput {
  slot: PlayerSlot;
  buttons: Button[];
}

// Validate one input message from a browser. Anything unexpected is rejected
// rather than guessed at, so a bad client can't press keys for another seat.
export function parsePlayerInput(message: unknown): PlayerInput | null {
  if (!message || typeof message !== 'object') return null;
  const { slot, buttons } = message as { slot?: unknown; buttons?: unknown };
  if (!isPlayerSlot(slot) || !Array.isArray(buttons)) return null;
  if (buttons.length > BUTTONS.length || !buttons.every(isButton)) return null;
  return { slot, buttons: [...new Set(buttons)] };
}

export interface KeyChange {
  key: string;
  down: boolean;
}

// Keeps what each player is holding and returns only the key changes, so a
// held button isn't re-sent 60 times a second.
export class InputState {
  private readonly held = new Map<PlayerSlot, Set<Button>>();

  constructor(private readonly keymap: Record<PlayerSlot, Record<Button, string>> = DEFAULT_KEYMAP) {}

  apply(input: PlayerInput): KeyChange[] {
    const before = this.held.get(input.slot) ?? new Set<Button>();
    const after = new Set(input.buttons);
    const changes: KeyChange[] = [];
    for (const button of BUTTONS) {
      const wasDown = before.has(button);
      const isDown = after.has(button);
      if (wasDown === isDown) continue;
      changes.push({ key: this.keymap[input.slot][button], down: isDown });
    }
    this.held.set(input.slot, after);
    return changes;
  }

  // Release everything a player holds, e.g. when their seat is freed.
  releaseAll(slot: PlayerSlot): KeyChange[] {
    return this.apply({ slot, buttons: [] });
  }
}

export function duplicateBindings(keymap: Record<PlayerSlot, Record<Button, string>> = DEFAULT_KEYMAP): string[] {
  const seen = new Map<string, string>();
  const dupes: string[] = [];
  for (const slot of PLAYER_SLOTS) {
    for (const button of BUTTONS) {
      const key = keymap[slot][button];
      const owner = `P${slot} ${button}`;
      if (seen.has(key)) dupes.push(`${key}: ${seen.get(key)} and ${owner}`);
      else seen.set(key, owner);
    }
  }
  return dupes;
}
