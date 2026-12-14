// The lobby's room list, checked against a stand-in database that records the
// queries: a room with no `listed` key (from before the key was stored) counts
// as listed (#149), the same reading as migration 015.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from '../db';
import { RoomManager } from './manager';

const row = (settings: object) => ({
  id: 'r1', code: 'AAAAAA', name: 'Old room', game_id: 'fourinarow', host_id: 'h1', host_name: 'Host',
  settings, seats: {}, game: { status: 'idle', state: null, startedAt: null, players: null }, password_hash: null,
});

function dbWith(rows: object[]) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (/FROM rooms r JOIN users u/.test(sql) && /closed_at IS NULL/.test(sql)) return { rows };
      return { rows: [] };
    },
  } as unknown as Db;
  return { db, queries };
}

test('rooms with no listed key count as listed in the lobby (GH #149)', async () => {
  // A room from before `listed` was stored: `{}` settings, no key at all.
  const { db, queries } = dbWith([row({ gameConfig: {} }), row({ listed: false, gameConfig: {} })]);
  const mgr = new RoomManager(db, () => {}, () => {});
  const rooms = await mgr.list('u1');
  const q = queries.find((x) => /closed_at IS NULL/.test(x.sql))!;
  assert.match(q.sql, /COALESCE\(\(r\.settings->>'listed'\)::boolean, true\)/,
    'the lobby query reads a missing listed as listed, like migration 015');
  assert.equal(rooms.length, 2, 'the room with no key is not hidden from the lobby');
  assert.equal(rooms[0].listed, true, 'and is not marked invite-only');
  assert.equal(rooms[1].listed, false, 'a room that says unlisted still is');
});
