// Clue Words bots and AI players in a room (#102): bots fill a table, their
// actions are legal, and an illegal bot answer falls back to the clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room, type RoomHooks, type RoomRecord, type RoomUser } from './room';
import { DEFAULT_SETTINGS } from '../../shared/protocol';
import { BOTS } from '../../shared/bots';
import type { ClueWordsView } from '../../shared/games/cluewords';

const host: RoomUser = { id: 'h', name: 'Sam', guest: false };

function setup(ai = false) {
  let now = 1_000_000;
  const timers: { at: number; fn: () => void; live: boolean }[] = [];
  const rec: RoomRecord = {
    id: 'r1', code: 'ABC123', name: 'Words', gameId: 'cluewords', hostId: host.id, hostName: host.name,
    settings: { ...DEFAULT_SETTINGS, gameConfig: {} },
    seats: {}, game: { status: 'idle', state: null, startedAt: null, players: null }, passwordHash: null, banned: [],
  };
  let seed = 31;
  const hooks: RoomHooks = {
    now: () => now,
    random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; },
    setTimer: (ms, fn) => { const t = { at: now + ms, fn, live: true }; timers.push(t); return () => { t.live = false; }; },
    save: () => {}, chat: () => {}, gameOver: () => {}, changed: () => {}, kick: () => {},
    ...(ai ? { aiAvailable: () => true, aiAsk: async (_s: string, user: string) => {
      const options = user.split('Options:')[1]?.split('\n').filter((l) => /^\d+\./.test(l)) ?? [];
      return JSON.stringify({ thought: 'first', choice: options.length > 3 ? 2 : 1 });
    } } : {}),
  };
  const room = new Room(rec, hooks);
  room.join(host);
  return { room, rec, advance: (ms = 2000) => { now += ms; for (const t of [...timers]) if (t.live && t.at <= now) { t.live = false; t.fn(); } } };
}

async function play(room: Room, advance: (ms?: number) => void, settle = false) {
  for (let i = 0; i < 500 && room.snapshotFor(host.id).game.status === 'playing'; i++) {
    advance();
    if (settle) await new Promise((r) => setImmediate(r));
  }
  assert.equal(room.snapshotFor(host.id).game.status, 'over', 'the game finished');
}

test('four bots can play a whole Clue Words game', async () => {
  const { room, advance } = setup();
  for (const seat of ['amber', 'teal', 'violet', 'rose']) room.handle(host, { t: 'addBot', seat });
  room.handle(host, { t: 'start' });
  await play(room, advance);
});

test('an illegal bot clue falls back to the clock instead of stalling the room', () => {
  const { room, rec, advance } = setup();
  for (const seat of ['amber', 'teal', 'violet', 'rose']) room.handle(host, { t: 'addBot', seat });
  const real = BOTS.cluewords;
  BOTS.cluewords = (view: unknown, seat: string) => {
    const v = view as ClueWordsView;
    return v.phase === 'clue' ? { type: 'clue', word: 'BIRD', count: 1 } : real(v, seat, Math.random);
  };
  try {
    room.handle(host, { t: 'start' });
    const before = (rec.game.state as ClueWordsView).turnTeam;
    advance();
    const after = (rec.game.state as ClueWordsView).turnTeam;
    assert.notEqual(after, before, 'the turn passed after the refused clue');
  } finally {
    BOTS.cluewords = real;
  }
});

test('AI seats can play through the model', async () => {
  const { room, advance } = setup(true);
  assert.equal(room.snapshotFor(host.id).room.aiPlayers, true);
  for (const seat of ['amber', 'teal', 'violet', 'rose']) room.handle(host, { t: 'addBot', seat, ai: true });
  room.handle(host, { t: 'start' });
  await play(room, advance, true);
});
