// What Am I? bots and AI players in a room (#103): seats can be filled and
// the table reaches the end of everyone's turn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room, type RoomHooks, type RoomRecord, type RoomUser } from './room';
import { DEFAULT_SETTINGS } from '../../shared/protocol';

const host: RoomUser = { id: 'h', name: 'Sam', guest: false };

function setup(ai = false) {
  let now = 1_000_000;
  const timers: { at: number; fn: () => void; live: boolean }[] = [];
  const rec: RoomRecord = {
    id: 'r1', code: 'ABC123', name: 'What Am I?', gameId: 'whatami', hostId: host.id, hostName: host.name,
    settings: { ...DEFAULT_SETTINGS, gameConfig: { players: 3, category: 'animals', custom: [] } },
    seats: {}, game: { status: 'idle', state: null, startedAt: null, players: null }, passwordHash: null, banned: [],
  };
  let seed = 17;
  const hooks: RoomHooks = {
    now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; },
    setTimer: (ms, fn) => { const t = { at: now + ms, fn, live: true }; timers.push(t); return () => { t.live = false; }; },
    save: () => {}, chat: () => {}, gameOver: () => {}, changed: () => {}, kick: () => {},
    ...(ai ? { aiAvailable: () => true, aiAsk: async () => '{"thought":"first","choice":1}' } : {}),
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
  assert.equal(room.snapshotFor(host.id).game.status, 'over', 'everyone had a turn');
}

test('three rule bots play a whole What Am I? game', async () => {
  const { room, advance } = setup();
  for (const seat of ['amber', 'teal', 'violet']) room.handle(host, { t: 'addBot', seat });
  room.handle(host, { t: 'start' });
  await play(room, advance);
});

test('AI seats play through the model', async () => {
  const { room, advance } = setup(true);
  assert.equal(room.snapshotFor(host.id).room.aiPlayers, true);
  for (const seat of ['amber', 'teal', 'violet']) room.handle(host, { t: 'addBot', seat, ai: true });
  room.handle(host, { t: 'start' });
  await play(room, advance, true);
});
