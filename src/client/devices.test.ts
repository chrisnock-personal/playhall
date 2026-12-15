import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withTimeout } from './devices';

test('withTimeout passes through a value that arrives in time', async () => {
  assert.equal(await withTimeout(Promise.resolve(7), 50, 'late'), 7);
});

test('withTimeout passes through an error that arrives in time', async () => {
  await assert.rejects(withTimeout(Promise.reject(new Error('no mic')), 50, 'late'), /no mic/);
});

test('withTimeout rejects with its message when the promise never settles (#158)', async () => {
  const never = new Promise<number>(() => {});
  const t0 = Date.now();
  await assert.rejects(withTimeout(never, 30, 'Couldn’t connect to voice'), /Couldn’t connect to voice/);
  assert.ok(Date.now() - t0 >= 25);
});

test('withTimeout clears its timer, so a settled call leaves nothing pending', async () => {
  // If the timer were left running, node:test would wait for it; a long one shows that.
  assert.equal(await withTimeout(Promise.resolve('ok'), 60_000, 'late'), 'ok');
});
