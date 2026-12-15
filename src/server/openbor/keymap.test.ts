import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUTTONS,
  DEFAULT_KEYMAP,
  InputState,
  PLAYER_SLOTS,
  SCANCODES,
  SDID_BY_BUTTON,
  duplicateBindings,
  parsePlayerInput,
  scancodeOf,
} from './keymap';

test('every player has a different key for every button', () => {
  assert.deepEqual(duplicateBindings(), []);
});

test('every default key has an SDL scancode, and no two keys share one', () => {
  const keys = new Set(PLAYER_SLOTS.flatMap((slot) => BUTTONS.map((button) => DEFAULT_KEYMAP[slot][button])));
  for (const key of keys) assert.equal(typeof SCANCODES[key], 'number', `${key} has a scancode`);
  const codes = [...keys].map((key) => SCANCODES[key]);
  assert.equal(new Set(codes).size, codes.length, 'each physical key has one scancode');
});

test('a key with no scancode is refused, not sent as a guess', () => {
  assert.equal(scancodeOf('z'), 29);
  assert.throws(() => scancodeOf('F13'), /No scancode known for key "F13"/);
});

test('our buttons map to the engine slots for up, attack, jump and start', () => {
  assert.deepEqual(SDID_BY_BUTTON, { up: 0, down: 1, left: 2, right: 3, attack: 4, jump: 8, special: 9, start: 10 });
  assert.equal(new Set(Object.values(SDID_BY_BUTTON)).size, BUTTONS.length, 'no two buttons share an engine slot');
});

test('duplicate bindings are reported', () => {
  const keymap = structuredClone(DEFAULT_KEYMAP);
  keymap[2].attack = 'z';
  assert.match(duplicateBindings(keymap).join('\n'), /z: P1 attack and P2 attack/);
});

test('input messages are checked before any key is pressed', () => {
  assert.deepEqual(parsePlayerInput({ slot: 1, buttons: ['attack', 'attack', 'jump'] }), {
    slot: 1,
    buttons: ['attack', 'jump'],
  });
  assert.equal(parsePlayerInput({ slot: 5, buttons: [] }), null);
  assert.equal(parsePlayerInput({ slot: '1', buttons: [] }), null);
  assert.equal(parsePlayerInput({ slot: 1, buttons: ['fire'] }), null);
  assert.equal(parsePlayerInput({ slot: 1, buttons: 'attack' }), null);
  assert.equal(parsePlayerInput(null), null);
  assert.equal(parsePlayerInput('{"slot":1}'), null);
});

test('only changed keys are sent, and releasing a seat frees its keys', () => {
  const state = new InputState();
  assert.deepEqual(state.apply({ slot: 1, buttons: ['left', 'attack'] }), [
    { key: 'Left', down: true },
    { key: 'z', down: true },
  ]);
  assert.deepEqual(state.apply({ slot: 1, buttons: ['left', 'attack'] }), [], 'held keys are not re-sent');
  assert.deepEqual(state.apply({ slot: 1, buttons: ['attack'] }), [{ key: 'Left', down: false }]);
  assert.deepEqual(state.releaseAll(1), [{ key: 'z', down: false }]);
  assert.deepEqual(state.releaseAll(1), [], 'nothing left to release');
});

test('players do not share held state', () => {
  const state = new InputState();
  state.apply({ slot: 1, buttons: ['jump'] });
  assert.deepEqual(state.apply({ slot: 2, buttons: ['jump'] }), [{ key: 'h', down: true }]);
});
