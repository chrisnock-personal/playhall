// OpenBOR spike (phase 3, #7, #174): a per-seat limit on key changes. Each key
// change starts an xdotool process, so a client sending button changes as fast
// as it can would load the machine. Each seat gets a budget of key changes
// (a token bucket). Messages that change nothing, such as the 60-a-second
// repeat of held buttons, cost nothing. An update over budget isn't dropped:
// it waits until the budget allows it, and a newer update from the same seat
// replaces it, so the game always ends up with the player's latest buttons and
// no key is left held down. Pure logic: the clock is passed in for tests.

import { InputState, type KeyChange, type PlayerInput, type PlayerSlot } from './keymap';

/** Key changes a seat may make per second, on average. A fast player pressing
 *  10 buttons a second makes 20 (down and up). */
export const KEY_CHANGES_PER_SECOND = 60;
/** Changes a seat may make at once: every one of its 8 buttons down, then up. */
export const KEY_CHANGE_BURST = 16;

export interface LimitClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
}

const realClock: LimitClock = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

export class SeatInputLimiter {
  private readonly tokens = new Map<PlayerSlot, { left: number; at: number }>();
  private readonly waiting = new Map<PlayerSlot, { input: PlayerInput; timer: unknown }>();
  /** Updates that had to wait for the budget, for the log. */
  delayed = 0;

  constructor(
    private readonly state: InputState,
    private readonly send: (changes: KeyChange[]) => void,
    private readonly perSecond: number = KEY_CHANGES_PER_SECOND,
    private readonly burst: number = KEY_CHANGE_BURST,
    private readonly clock: LimitClock = realClock,
  ) {}

  /** A seat's new buttons: applied now if its budget allows, else as soon as it does. */
  push(input: PlayerInput): void {
    const waiting = this.waiting.get(input.slot);
    if (waiting) {
      waiting.input = input;
      return;
    }
    this.tryApply(input);
  }

  /** Release a seat's keys now (it left), and forget any update still waiting.
   *  Not limited: the server decides this, not the player. */
  release(slot: PlayerSlot): KeyChange[] {
    this.cancel(slot);
    return this.state.releaseAll(slot);
  }

  /** Forget every waiting update (the runner is stopping). */
  cancelAll(): void {
    for (const slot of [...this.waiting.keys()]) this.cancel(slot);
  }

  private cancel(slot: PlayerSlot): void {
    const waiting = this.waiting.get(slot);
    if (!waiting) return;
    this.clock.clearTimeout(waiting.timer);
    this.waiting.delete(slot);
  }

  private budget(slot: PlayerSlot): number {
    const now = this.clock.now();
    const was = this.tokens.get(slot) ?? { left: this.burst, at: now };
    const left = Math.min(this.burst, was.left + ((now - was.at) * this.perSecond) / 1000);
    this.tokens.set(slot, { left, at: now });
    return left;
  }

  private tryApply(input: PlayerInput): void {
    const cost = this.state.preview(input).length;
    if (cost === 0) return;
    const left = this.budget(input.slot);
    // An update dearer than the whole bucket goes once the bucket is full, and
    // leaves it in debt, so it can't wait forever.
    const need = Math.min(cost, this.burst);
    if (left >= need) {
      this.tokens.set(input.slot, { left: left - cost, at: this.clock.now() });
      this.send(this.state.apply(input));
      return;
    }
    this.delayed++;
    // +1 ms guards against a timer firing early.
    const waitMs = Math.ceil(((need - left) * 1000) / this.perSecond) + 1;
    const entry = {
      input,
      timer: this.clock.setTimeout(() => {
        this.waiting.delete(input.slot);
        this.tryApply(entry.input);
      }, waitMs),
    };
    this.waiting.set(input.slot, entry);
  }
}
