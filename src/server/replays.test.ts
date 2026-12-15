import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Db } from './db';
import { Auth } from './auth';
import { createApp } from './http';
import type { RoomManager } from './rooms/manager';
import type { RoomSockets } from './ws';
import { isPrivateRoom, playerStats, recordGame, replay } from './stats';
import type { FinishedGame } from './rooms/room';
import { DEFAULT_SETTINGS } from '../shared/protocol';

const SECRET = 'test-only-secret-0123456789abcdef0123456789';

const HOST = '00000000-0000-0000-0000-0000000000a1';
const AMBER = '00000000-0000-0000-0000-0000000000a2';
const TEAL = '00000000-0000-0000-0000-0000000000a3';
const STRANGER = '00000000-0000-0000-0000-0000000000a4';

/** One stored four-in-a-row game, from a private room or not. */
function gamesDb(isPrivate: boolean) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (/FROM games g JOIN rooms r/.test(sql)) {
        return { rows: params[0] === '41' ? [{
          id: '41', game_id: 'fourinarow', room: 'Locked room', ended_at: new Date(),
          players: { amber: { userId: AMBER, name: 'Amber' }, teal: { userId: TEAL, name: 'Teal' } },
          result: { winner: 'amber', reason: 'four in a row' }, state: { moves: [3, 4, 3, 4, 3, 4, 3] },
          private: isPrivate, host_id: HOST,
        }] : [] };
      }
      if (/FROM users WHERE id = \$1/.test(sql)) return { rows: [{ id: params[0], display_name: 'Amber', kind: 'account', created_at: new Date() }] };
      return { rows: [] };
    },
  } as unknown as Db;
  return { db, queries };
}

test('a game from a private room replays only for the people in it (GH #145)', async () => {
  const { db } = gamesDb(true);
  assert.equal(await replay(db, '41', { id: STRANGER }), 'private', 'someone who was never in the room');
  assert.equal(await replay(db, '41', { id: STRANGER, admin: false }), 'private');
  for (const [who, viewer] of [['a player', { id: AMBER }], ['the other player', { id: TEAL }], ['the host recorded with the game', { id: HOST }], ['an admin', { id: STRANGER, admin: true }]] as const) {
    const r = await replay(db, '41', viewer);
    assert.ok(r && r !== 'private', `${who} can replay it`);
    assert.equal(r.room, 'Locked room');
  }
});

test('a game from a public room still replays for anyone signed in (GH #145)', async () => {
  const { db } = gamesDb(false);
  const r = await replay(db, '41', { id: STRANGER });
  assert.ok(r && r !== 'private');
  assert.ok(r.frames.length > 1);
});

test('private games are left out of other people’s stats, not your own (GH #145)', async () => {
  const { db, queries } = gamesDb(true);
  await playerStats(db, AMBER, 'all', 'all', STRANGER);
  const theirs = queries.find((q) => /FROM game_results r/.test(q.sql) && /ORDER BY r.ended_at DESC/.test(q.sql))!;
  assert.match(theirs.sql, /NOT COALESCE\(g\.private, false\)/);
  assert.equal(theirs.params[2], false, 'someone else: private games filtered out');
  queries.length = 0;
  await playerStats(db, AMBER, 'all', 'all', AMBER);
  const mine = queries.find((q) => /FROM game_results r/.test(q.sql) && /ORDER BY r.ended_at DESC/.test(q.sql))!;
  assert.equal(mine.params[2], true, 'your own stats keep them');
});

test('which rooms are private, and stored games say so (GH #145)', async () => {
  const listed = { ...DEFAULT_SETTINGS, listed: true, gameConfig: {} };
  assert.equal(isPrivateRoom({ passwordHash: null, settings: listed }), false);
  assert.equal(isPrivateRoom({ passwordHash: 'x', settings: listed }), true, 'a password room');
  assert.equal(isPrivateRoom({ passwordHash: null, settings: { ...listed, listed: false } }), true, 'an unlisted room');
  assert.equal(isPrivateRoom({ passwordHash: null, settings: { ...listed, practice: true } }), true, 'a practice room');
  assert.equal(isPrivateRoom({ passwordHash: null, settings: {} as unknown as typeof listed }), false,
    'a room from before the listed key was stored counts as listed, the reading of migration 015 (GH #149)');

  const queries: { sql: string; params: unknown[] }[] = [];
  const query = async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params });
    return /INSERT INTO games/.test(sql) ? { rows: [{ id: '7' }] } : { rows: [] };
  };
  const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Db;
  const g: FinishedGame = {
    rec: {
      id: 'r1', code: 'LOCK12', name: 'Locked room', gameId: 'fourinarow', hostId: HOST, hostName: 'Host',
      settings: listed, passwordHash: 'hash', banned: [],
      seats: {}, game: { status: 'over', state: null, startedAt: 0, players: null },
    },
    result: { winner: 'amber', reason: 'four in a row' },
    state: { moves: [] },
    players: { amber: { userId: AMBER, name: 'Amber', guest: false }, teal: { userId: TEAL, name: 'Teal', guest: false } },
    counted: true, note: null,
  };
  await recordGame(db, g);
  const insert = queries.find((q) => /INSERT INTO games/.test(q.sql))!;
  assert.match(insert.sql, /private, host_id\)/);
  assert.equal(insert.params.at(-2), true, 'the room is private');
  assert.equal(insert.params.at(-1), HOST, 'the host when the game was stored, not the room\u2019s later host (GH #149)');
});

test('replay access reads the host recorded with the game, not the room\u2019s current host (GH #149)', async () => {
  const { db, queries } = gamesDb(true);
  await replay(db, '41', { id: HOST });
  const q = queries.find((x) => /FROM games g JOIN rooms r/.test(x.sql))!;
  assert.match(q.sql, /g\.host_id/);
  assert.doesNotMatch(q.sql, /r\.host_id/);
});

test('a private game and a missing one answer the same: 404 (GH #149)', async () => {
  const db = gamesDb(true).db;
  const auth = new Auth(db, SECRET);
  const app = createApp({
    auth, db, staticDir: '/no/such/dir',
    rooms: {} as unknown as RoomManager,
    sockets: {} as unknown as RoomSockets,
  });
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = async (path: string, token: string) => {
    const res = await fetch(url + path, { headers: { authorization: `Bearer ${token}` } });
    return { status: res.status, body: await res.json() as { error?: string; room?: string } };
  };
  try {
    const stranger = auth.sign({ id: STRANGER, name: 'Stranger', guest: false, admin: false });
    const privateGame = await get('/api/games/41', stranger);
    const missing = await get('/api/games/42', stranger);
    assert.equal(privateGame.status, 404, 'not 403: that would tell an outsider which ids are private');
    assert.deepEqual(privateGame.body, missing.body, 'a private game and a missing one are indistinguishable');
    const player = auth.sign({ id: AMBER, name: 'Amber', guest: false, admin: false });
    const own = await get('/api/games/41', player);
    assert.equal(own.status, 200, 'someone who was in it still gets the replay');
    assert.equal(own.body.room, 'Locked room');
  } finally {
    server.close();
  }
});
