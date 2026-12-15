// Checks against a real Postgres: the migrations run in a throwaway schema,
// which is dropped afterwards. They need DATABASE_URL (CI has one) and are
// skipped without it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { migrate, type Db } from './db';
import { leaderboard, nameFilter, recordGame } from './stats';
import type { FinishedGame } from './rooms/room';
import { DEFAULT_SETTINGS } from '../shared/protocol';

const url = process.env.DATABASE_URL;

/** Runs fn against a fresh schema with every migration applied. */
async function withSchema(fn: (db: Db) => Promise<void>): Promise<void> {
  const schema = `t_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Pool({ connectionString: url, max: 1 });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const db = new pg.Pool({ connectionString: url, max: 4, options: `-c search_path=${schema}` });
  try {
    await migrate(db, path.join(process.cwd(), 'migrations'));
    await fn(db);
  } finally {
    await db.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
}

async function guest(db: Db, name: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(`INSERT INTO users (kind, display_name) VALUES ('guest', $1) RETURNING id`, [name]);
  return rows[0].id;
}

async function room(db: Db, host: string, listed: boolean): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO rooms (code, name, game_id, host_id, settings, game) VALUES ($1, 'Table', 'cameratable', $2, $3, '{}') RETURNING id`,
    [randomUUID().slice(0, 8), host, JSON.stringify({ ...DEFAULT_SETTINGS, listed })]);
  return rows[0].id;
}

/** A two-player camera table game under `name`, won by `winner` (Kai or Alex). */
function game(roomId: string, host: string, listed: boolean, name: string, kai: string, alex: string, winner: 'Kai' | 'Alex'): FinishedGame {
  return {
    rec: {
      id: roomId, code: 'CAM123', name: 'Table', gameId: 'cameratable', hostId: host, hostName: 'Host',
      settings: { ...DEFAULT_SETTINGS, listed, gameConfig: { name, seats: 2 } }, passwordHash: null, banned: [],
      seats: {}, game: { status: 'over', state: null, startedAt: Date.now(), players: null },
    },
    result: { winner: winner === 'Kai' ? 'amber' : 'teal', placings: winner === 'Kai' ? [['amber'], ['teal']] : [['teal'], ['amber']], reason: 'the agreed result' },
    state: { config: { name, seats: 2, playersScore: true } },
    players: { amber: { userId: kai, name: 'Kai', guest: true }, teal: { userId: alex, name: 'Alex', guest: true } },
    counted: true, note: null,
  };
}

test('deleting a game’s recorded host keeps the game, with no host (GH #156)', { skip: !url }, async () => {
  await withSchema(async (db) => {
    const host = await guest(db, 'Host');
    const current = await guest(db, 'Later host');
    const roomId = await room(db, current, true);
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO games (room_id, game_id, players, result, state, ended_at, host_id)
       VALUES ($1, 'cameratable', '{}', '{}', '{}', now(), $2) RETURNING id`, [roomId, host]);
    await db.query('DELETE FROM users WHERE id = $1', [host]);
    const after = await db.query<{ host_id: string | null }>('SELECT host_id FROM games WHERE id = $1', [rows[0].id]);
    assert.equal(after.rows.length, 1, 'the game is still there');
    assert.equal(after.rows[0].host_id, null, 'with no recorded host');
  });
});

test('a guessed private-room name shows none of its results; a public name still works (GH #151)', { skip: !url }, async () => {
  await withSchema(async (db) => {
    const kai = await guest(db, 'Kai');
    const alex = await guest(db, 'Alex');
    const publicRoom = await room(db, kai, true);
    const privateRoom = await room(db, kai, false);
    await recordGame(db, game(publicRoom, kai, true, 'Ticket', kai, alex, 'Kai'));
    await recordGame(db, game(privateRoom, kai, false, 'Ticket', kai, alex, 'Kai'));
    await recordGame(db, game(privateRoom, kai, false, 'Hidden Lodge', kai, alex, 'Alex'));

    const points = (b: Awaited<ReturnType<typeof leaderboard>>) => [...b.ranked, ...b.unranked].map((r) => [r.name, r.points]);

    const guessed = await leaderboard(db, 'cameratable', 'all', nameFilter('hidden lodge') ?? null);
    assert.deepEqual(points(guessed), [], 'a name played only in a private room has no board');

    const shared = await leaderboard(db, 'cameratable', 'all', nameFilter('TICKET') ?? null);
    assert.deepEqual(points(shared), [['Kai', 3], ['Alex', 0]], 'the public board counts only the public game, not the private one under the same name');

    const main = await leaderboard(db, 'cameratable', 'all');
    assert.deepEqual(points(main), [['Kai', 6], ['Alex', 3]], 'the main board is unchanged and still counts private games');
  });
});

test('a room’s own standings after a private game include that game (GH #151)', { skip: !url }, async () => {
  await withSchema(async (db) => {
    const kai = await guest(db, 'Kai');
    const alex = await guest(db, 'Alex');
    const privateRoom = await room(db, kai, false);
    const standings = await recordGame(db, game(privateRoom, kai, false, 'Hidden Lodge', kai, alex, 'Kai'));
    const own = standings?.players.find((p) => p.userId === kai);
    assert.equal(own?.total, 3, 'the players in the room see their private game in the standings');
  });
});
