// Pong bots in a room (#105): the bot chases the ball between ticks, but the
// room only broadcasts and saves once per tick, not once per paddle action.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room, type RoomHooks, type RoomRecord, type RoomUser } from './room';
import { DEFAULT_SETTINGS } from '../../shared/protocol';
import { COURT, PADDLE, TICK_MS } from '../../shared/games/pong';
import type { PongView } from '../../shared/games/pong';

const host: RoomUser = { id: 'h', name: 'Sam', guest: false };

function setup(level?: 'gentle' | 'fair' | 'strong') {
  let now = 1_000_000;
  const timers: { at: number; fn: () => void; live: boolean }[] = [];
  let changed = 0;
  const rec: RoomRecord = {
    id: 'r1', code: 'ABC123', name: 'Paddle Duel', gameId: 'pong', hostId: host.id, hostName: host.name,
    settings: { ...DEFAULT_SETTINGS, gameConfig: {} },
    seats: {}, game: { status: 'idle', state: null, startedAt: null, players: null }, passwordHash: null, banned: [],
  };
  const hooks: RoomHooks = {
    now: () => now, random: () => 0.5,
    setTimer: (ms, fn) => { const t = { at: now + ms, fn, live: true }; timers.push(t); return () => { t.live = false; }; },
    save: () => {}, chat: () => {}, gameOver: () => {}, changed: () => { changed++; }, kick: () => {},
  };
  const room = new Room(rec, hooks);
  room.join(host);
  room.handle(host, { t: 'sit', seat: 'amber' });
  room.handle(host, { t: 'addBot', seat: 'teal', ...(level ? { level } : {}) });
  room.handle(host, { t: 'start' });
  return {
    room, rec,
    changes: () => changed,
    view: () => room.snapshotFor(host.id).game.view as PongView,
    advance: () => {
      now += TICK_MS;
      for (const t of [...timers]) if (t.live && t.at <= now) { t.live = false; t.fn(); }
    },
  };
}

test('the host can seat a levelled Pong bot, which moves its paddle', () => {
  const r = setup('strong');
  const seats = r.room.snapshotFor(host.id).seats;
  assert.equal(seats.find((s) => s.id === 'teal')?.name, 'Ada (strong bot)');
  assert.equal(r.view().players.teal.y, (COURT.h - PADDLE.h) / 2);
  let moved = false;
  for (let i = 0; i < 40 && !moved; i++) {
    r.advance();
    moved = r.view().players.teal.y !== (COURT.h - PADDLE.h) / 2;
  }
  assert.ok(moved, 'the bot moved its paddle without a turn');
});

test('a whole Pong game finishes, with at most one broadcast per tick', () => {
  const r = setup('fair');
  let ticks = 0;
  while (r.room.snapshotFor(host.id).game.status === 'playing' && ticks < 10_000) {
    r.advance();
    ticks++;
  }
  assert.equal(r.room.snapshotFor(host.id).game.status, 'over', 'the game ended');
  assert.ok(ticks > 10, `played ${ticks} ticks`);
  // One touch per tick, plus the ones around starting and finishing.
  assert.ok(r.changes() <= ticks + 10, `${r.changes()} broadcasts for ${ticks} ticks`);
});
