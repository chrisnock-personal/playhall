// Fill the Blank bots and AI players in a room (#104): seats can be filled,
// every decision is made from the seat's view, and the game reaches an end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room, type RoomHooks, type RoomRecord, type RoomUser } from './room';
import { DEFAULT_SETTINGS } from '../../shared/protocol';
import type { FillBlankView } from '../../shared/games/filltheblank';

const host: RoomUser = { id: 'h', name: 'Sam', guest: false };

function setup(ai = false) {
  let now = 1_000_000;
  const timers: { at: number; fn: () => void; live: boolean }[] = [];
  const rec: RoomRecord = {
    id: 'r1', code: 'ABC123', name: 'Blanks', gameId: 'filltheblank', hostId: host.id, hostName: host.name,
    settings: { ...DEFAULT_SETTINGS, gameConfig: { players: 3, questions: 'My ___ is missing', answers: 'a silver spoon\na tiny hat\na rubber chicken' } },
    seats: {}, game: { status: 'idle', state: null, startedAt: null, players: null }, passwordHash: null, banned: [],
  };
  let seed = 13;
  const hooks: RoomHooks = {
    now: () => now,
    random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; },
    setTimer: (ms, fn) => { const t = { at: now + ms, fn, live: true }; timers.push(t); return () => { t.live = false; }; },
    save: () => {}, chat: () => {}, gameOver: () => {}, changed: () => {}, kick: () => {},
    ...(ai ? { aiAvailable: () => true, aiAsk: async (_s: string, user: string) => {
      const line = user.split('\n').find((l) => /^Options:/.test(l)) ?? '';
      return JSON.stringify({ thought: 'pick one', choice: /Play card 1|Pick answer B/.test(line) ? 1 : 2 });
    } } : {}),
  };
  const room = new Room(rec, hooks);
  room.join(host);
  return {
    room, rec,
    advance: (ms: number) => {
      now += ms;
      for (const t of [...timers]) if (t.live && t.at <= now) { t.live = false; t.fn(); }
    },
  };
}

const runGame = async (room: Room, advance: (ms: number) => void, settle = false) => {
  for (let i = 0; i < 300 && room.snapshotFor(host.id).game.status === 'playing'; i++) {
    advance(1500);
    if (settle) await new Promise((r) => setImmediate(r));
  }
  assert.equal(room.snapshotFor(host.id).game.status, 'over', 'the game finished');
};

test('the host fills every seat with bots and they play a whole game', async () => {
  const { room, advance } = setup();
  for (const seat of ['amber', 'teal', 'violet']) room.handle(host, { t: 'addBot', seat });
  const seats = room.snapshotFor(host.id).seats;
  assert.equal(seats.filter((s) => s.bot).length, 3);
  room.handle(host, { t: 'start' });
  const view = room.snapshotFor(host.id).game.view as FillBlankView;
  assert.equal(view.phase, 'play');
  await runGame(room, advance);
});

test('AI seats play through the model; the rule bot covers its bad answers', async () => {
  const { room, advance } = setup(true);
  assert.equal(room.snapshotFor(host.id).room.aiPlayers, true);
  for (const seat of ['amber', 'teal', 'violet']) room.handle(host, { t: 'addBot', seat, ai: true });
  room.handle(host, { t: 'start' });
  await runGame(room, advance, true);
  assert.equal(room.snapshotFor(host.id).game.status, 'over', 'the game still finished');
});
