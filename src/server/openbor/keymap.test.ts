import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_KEYMAP, InputState, duplicateBindings, parsePlayerInput } from './keymap';

test('every player has a different key for every button', () => {
  assert.deepEqual(duplicateBindings(), []);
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
