import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalCloseReason } from './useRoom';

test('a password change has a clearer close message than an expired session (#151)', () => {
  assert.equal(finalCloseReason(4402), 'Your password was changed. Sign in again.');
  assert.equal(finalCloseReason(4401), 'Your session has expired. Sign in again.');
  assert.notEqual(finalCloseReason(4402), finalCloseReason(4401));
});
