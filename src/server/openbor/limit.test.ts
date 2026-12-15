import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InputState, type Button, type KeyChange, type PlayerSlot } from './keymap';
import { KEY_CHANGE_BURST, SeatInputLimiter, type LimitClock } from './limit';

/** A clock the test moves by hand. */
function fakeClock() {
  let now = 0;
  let timers: { at: number; fn: () => void; id: number }[] = [];
  let next = 1;
  const clock: LimitClock = {
    now: () => now,
    setTimeout: (fn, ms) => { const id = next++; timers.push({ at: now + ms, fn, id }); return id; },
    clearTimeout: (id) => { timers = timers.filter((t) => t.id !== id); },
  };
  const advance = (ms: number) => {
    const until = now + ms;
    for (;;) {
      const due = timers.filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers = timers.filter((t) => t !== due);
      now = due.at;
      due.fn();
    }
    now = until;
  };
  return { clock, advance, pending: () => timers.length };
}

function setup(perSecond = 60, burst = KEY_CHANGE_BURST) {
  const { clock, advance, pending } = fakeClock();
  const sent: KeyChange[] = [];
  const limiter = new SeatInputLimiter(new InputState(), (c) => sent.push(...c), perSecond, burst, clock);
  const press = (slot: PlayerSlot, ...buttons: Button[]) => limiter.push({ slot, buttons });
  return { limiter, sent, press, advance, pending };
}

test('normal play goes straight through', () => {
  const { sent, press, pending } = setup();
  press(1, 'jump');
  press(1);
  press(1, 'left', 'attack');
  assert.deepEqual(sent, [
    { key: 'x', down: true }, { key: 'x', down: false },
    { key: 'Left', down: true }, { key: 'z', down: true },
  ]);
  assert.equal(pending(), 0);
});

test('repeating held buttons 60 times a second costs nothing', () => {
  const { limiter, sent, press, advance } = setup(60, 4);
  press(1, 'right');
  for (let i = 0; i < 600; i++) { press(1, 'right'); advance(1000 / 60); }
  assert.equal(sent.length, 1);
  assert.equal(limiter.delayed, 0);
});

test('a flood of changes is held to the budget, and ends on the latest buttons', () => {
  const { limiter, sent, press, advance } = setup(60, 16);
  // A client toggling all 8 buttons 1000 times a second for one second.
  const all: Button[] = ['up', 'down', 'left', 'right', 'attack', 'jump', 'special', 'start'];
  for (let i = 0; i < 1000; i++) { press(2, ...(i % 2 ? [] : all)); advance(1); }
  // 16 at once, then 60 a second: at most 16 + 60 in that second.
  assert.ok(sent.length <= 16 + 60, `${sent.length} key changes`);
  assert.ok(limiter.delayed > 0);
  advance(1000);
  // The last message was "nothing held" (i = 999): every key ends up released.
  const held = new Map<string, boolean>();
  for (const c of sent) held.set(c.key, c.down);
  assert.ok([...held.values()].every((down) => !down), 'no key left down');
});

test('one seat flooding does not slow the others', () => {
  const { sent, press, advance } = setup(60, 16);
  for (let i = 0; i < 50; i++) { press(1, ...(i % 2 ? [] : (['up', 'down', 'left', 'right'] as Button[]))); advance(1); }
  const before = sent.length;
  press(3, 'jump');
  assert.deepEqual(sent.slice(before), [{ key: 'KP_Decimal', down: true }]);
});

test('a waiting update is replaced by the newer one', () => {
  const { sent, press, advance, pending } = setup(10, 2);
  press(1, 'left', 'right'); // 2 changes: the whole budget
  press(1, 'jump'); // 3 changes: waits
  press(1, 'attack'); // replaces it
  assert.equal(pending(), 1);
  advance(1000);
  assert.deepEqual(sent.slice(2), [{ key: 'Left', down: false }, { key: 'Right', down: false }, { key: 'z', down: true }]);
});

test('a seat that leaves is released at once and its waiting update dropped', () => {
  const { limiter, sent, press, advance, pending } = setup(10, 2);
  press(4, 'up', 'down');
  press(4, 'attack');
  assert.equal(pending(), 1);
  assert.deepEqual(limiter.release(4), [{ key: 'Home', down: false }, { key: 'End', down: false }]);
  assert.equal(pending(), 0);
  advance(5000);
  assert.equal(sent.length, 2, 'nothing more sent after the release');
});

test('an update dearer than the whole budget still goes, once the budget is full', () => {
  const { sent, press, advance } = setup(10, 1);
  press(1, 'up');
  press(1, 'down'); // 2 changes with a bucket of 1: waits for a full bucket
  assert.equal(sent.length, 1);
  advance(150);
  assert.deepEqual(sent.slice(1), [{ key: 'Up', down: false }, { key: 'Down', down: true }]);
});

test('cancelAll forgets every waiting update', () => {
  const { limiter, press, pending } = setup(10, 1);
  press(1, 'up');
  press(1, 'down');
  press(2, 'up');
  press(2, 'down');
  assert.equal(pending(), 2);
  limiter.cancelAll();
  assert.equal(pending(), 0);
});
