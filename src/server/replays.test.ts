import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from './db';
import { isPrivateRoom, playerStats, recordGame, replay } from './stats';
import type { FinishedGame } from './rooms/room';
import { DEFAULT_SETTINGS } from '../shared/protocol';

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
        return { rows: [{
          id: '41', game_id: 'fourinarow', room: 'Locked room', ended_at: new Date(),
          players: { amber: { userId: AMBER, name: 'Amber' }, teal: { userId: TEAL, name: 'Teal' } },
          result: { winner: 'amber', reason: 'four in a row' }, state: { moves: [3, 4, 3, 4, 3, 4, 3] },
          private: isPrivate, host_id: HOST,
        }] };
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
  for (const [who, viewer] of [['a player', { id: AMBER }], ['the other player', { id: TEAL }], ['the host', { id: HOST }], ['an admin', { id: STRANGER, admin: true }]] as const) {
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
  assert.match(insert.sql, /private\)/);
  assert.equal(insert.params.at(-1), true);
});
