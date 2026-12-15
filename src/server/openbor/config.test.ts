import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAVE_SIZE, SAVE_VERSION, UNBOUND, keyOffset, withBindings } from './config';
import { DEFAULT_KEYMAP } from './keymap';

// A stand-in for an engine-written file: the right size and version, and
// marker values in the key slots so we can see which ones were changed.
function template(): Buffer {
  const buf = Buffer.alloc(SAVE_SIZE, 0xee);
  buf.writeInt32LE(SAVE_VERSION, 0);
  buf.writeInt32LE(100, 4); // gamma, an ordinary setting that must survive
  return buf;
}

test('key slots are laid out per player, 13 engine buttons each, 4 bytes apiece', () => {
  assert.equal(keyOffset(1, 0), 40);
  assert.equal(keyOffset(1, 8), 40 + 8 * 4);
  assert.equal(keyOffset(2, 0), 40 + 13 * 4);
  assert.equal(keyOffset(4, 10), 40 + (3 * 13 + 10) * 4);
  assert.ok(keyOffset(4, 12) + 4 <= SAVE_SIZE, 'the last key slot fits in the file');
});

test('P1 attack and jump land on the engine slots for attack and jump', () => {
  const out = withBindings(template());
  assert.equal(out.readInt32LE(keyOffset(1, 4)), 29, 'P1 attack is Z');
  assert.equal(out.readInt32LE(keyOffset(1, 8)), 27, 'P1 jump is X');
  assert.equal(out.readInt32LE(keyOffset(1, 10)), 40, 'P1 start is Return');
  assert.equal(out.readInt32LE(keyOffset(2, 4)), 10, 'P2 attack is G');
  assert.equal(out.readInt32LE(keyOffset(3, 0)), 96, 'P3 up is keypad 8');
});

test('only the mapped entries change, and the engine settings are kept', () => {
  const before = template();
  const out = withBindings(before);
  assert.equal(out.length, SAVE_SIZE);
  assert.equal(out.readInt32LE(0), SAVE_VERSION);
  assert.equal(out.readInt32LE(4), 100);
  // Engine buttons we don't map (attack2 = 5, attack3 = 6, screenshot = 11) keep their values.
  for (const sdid of [5, 6, 7, 11, 12]) {
    assert.equal(out.readInt32LE(keyOffset(1, sdid)), 0xeeeeeeee | 0, `P1 engine button ${sdid} unchanged`);
  }
  assert.notDeepEqual(out, before);
  assert.deepEqual(withBindings(out), out, 'writing the same bindings twice gives the same file');
});

test('an engine button left on one of our keys is cleared, others are kept', () => {
  // The engine's own P1 defaults: attack2 S, attack3 Z, attack4 X, screenshot F12.
  const before = template();
  before.writeInt32LE(22, keyOffset(1, 5));
  before.writeInt32LE(29, keyOffset(1, 6));
  before.writeInt32LE(27, keyOffset(1, 7));
  before.writeInt32LE(69, keyOffset(1, 11));
  before.writeInt32LE(11, keyOffset(3, 7)); // H, P2's jump, on another player's spare button
  const out = withBindings(before);
  assert.equal(out.readInt32LE(keyOffset(1, 6)), UNBOUND, 'attack3 no longer on Z (P1 attack)');
  assert.equal(out.readInt32LE(keyOffset(1, 7)), UNBOUND, 'attack4 no longer on X (P1 jump)');
  assert.equal(out.readInt32LE(keyOffset(3, 7)), UNBOUND, 'P3 attack4 no longer on H (P2 jump)');
  assert.equal(out.readInt32LE(keyOffset(1, 5)), UNBOUND, 'attack2 no longer on S (P2 down)');
  assert.equal(out.readInt32LE(keyOffset(1, 11)), 69, 'screenshot on F12 stays');
  assert.equal(out.readInt32LE(keyOffset(1, 8)), 27, 'P1 jump is still X');
});

test('the input buffer is not modified', () => {
  const before = template();
  const copy = Buffer.from(before);
  withBindings(before);
  assert.deepEqual(before, copy);
});

test('a file of another size or version is refused, not patched', () => {
  assert.throws(() => withBindings(Buffer.alloc(SAVE_SIZE + 4)), /bytes/);
  const wrongVersion = template();
  wrongVersion.writeInt32LE(0x00033749, 0);
  assert.throws(() => withBindings(wrongVersion), /different OpenBOR version/);
});

test('a keymap with an unknown key is refused before anything is written', () => {
  const keymap = structuredClone(DEFAULT_KEYMAP);
  keymap[3].jump = 'F13';
  assert.throws(() => withBindings(template(), keymap), /No scancode known for key "F13"/);
});

test('the default keymap writes without error', () => {
  assert.doesNotThrow(() => withBindings(template(), DEFAULT_KEYMAP));
});
