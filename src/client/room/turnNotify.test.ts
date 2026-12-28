import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RoomSnapshot } from '../../shared/protocol';
import { becameMyTurn } from '../kit/cues';
import { shouldNotifyTurn } from './turnNotify';

// Loose snapshots: only the fields the turn check reads.
const snap = (over: { seat?: string | null; status?: string; turn?: string[]; code?: string }): RoomSnapshot => ({
  room: { code: over.code ?? 'ABC' },
  you: { seat: over.seat === undefined ? 'amber' : over.seat },
  game: { status: over.status ?? 'playing', turnSeats: over.turn ?? [] },
} as unknown as RoomSnapshot);

const mine = snap({ turn: ['amber'] });
const notMine = snap({ turn: ['teal'] });

test('becameMyTurn: only on the change into your turn', () => {
  assert.equal(becameMyTurn(notMine, mine), true);
  assert.equal(becameMyTurn(mine, { ...mine }), false, 'still your turn: no new change');
  assert.equal(becameMyTurn(mine, notMine), false, 'your turn ended');
  assert.equal(becameMyTurn(snap({ turn: ['teal'], status: 'idle' }), mine), true, 'a game starting on your turn');
});

test('becameMyTurn: never for a watcher', () => {
  const watch = snap({ seat: null, turn: ['amber'] });
  assert.equal(becameMyTurn(snap({ seat: null, turn: [] }), watch), false);
});

test('shouldNotifyTurn: needs the choice on, permission, a hidden tab and the change', () => {
  const base = { prev: notMine, next: mine, enabled: true, permission: 'granted', hidden: true };
  assert.equal(shouldNotifyTurn(base), true);
  assert.equal(shouldNotifyTurn({ ...base, hidden: false }), false, 'tab visible: no notification');
  assert.equal(shouldNotifyTurn({ ...base, enabled: false }), false, 'choice off');
  assert.equal(shouldNotifyTurn({ ...base, permission: 'default' }), false, 'permission not granted');
  assert.equal(shouldNotifyTurn({ ...base, permission: 'denied' }), false, 'permission refused');
  assert.equal(shouldNotifyTurn({ ...base, prev: null }), false, 'first look: nothing to compare');
  assert.equal(shouldNotifyTurn({ ...base, prev: notMine, next: snap({ code: 'XYZ', turn: ['amber'] }) }), false, 'another room');
});
