// Checks against a real Postgres (DATABASE_URL). Each test runs in a throwaway schema.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { migrate, type Db } from './db';
import { chatLimitsFromEnv, cullClosedChat } from './retention';

const url = process.env.DATABASE_URL;

async function withSchema(fn: (db: Db, admin: pg.Pool) => Promise<void>): Promise<void> {
  const schema = `t_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Pool({ connectionString: url, max: 1 });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const db = new pg.Pool({ connectionString: url, max: 4, options: `-c search_path=${schema}` });
  try {
    await migrate(db, path.join(process.cwd(), 'migrations'));
    await fn(db, admin);
  } finally {
    await db.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
}

async function makeRoom(db: Db, closedDaysAgo: number | null): Promise<string> {
  const { rows: [host] } = await db.query<{ id: string }>(
    `INSERT INTO users (kind, display_name) VALUES ('guest', $1) RETURNING id`,
    [`h${randomBytes(3).toString('hex')}`],
  );
  const closedAt = closedDaysAgo === null ? null : closedDaysAgo;
  const { rows: [room] } = await db.query<{ id: string }>(
    `INSERT INTO rooms (code, name, game_id, host_id, settings, game, closed_at)
     VALUES ($1, 'r', 'g', $2, '{}', '{}',
             CASE WHEN $3::float8 IS NULL THEN NULL ELSE now() - ($3::float8 * interval '1 day') END)
     RETURNING id`,
    [randomBytes(4).toString('hex'), host.id, closedAt],
  );
  return room.id;
}

async function line(db: Db, roomId: string, lineId: number, daysAgo: number, body: string): Promise<number> {
  const { rows: [row] } = await db.query<{ id: string }>(
    `INSERT INTO chat_messages (room_id, line_id, channel, kind, name, body, created_at)
     VALUES ($1, $2, 'table', 'typed', 'n', $3, now() - ($4::float8 * interval '1 day')) RETURNING id`,
    [roomId, lineId, body, daysAgo],
  );
  return Number(row.id);
}

async function ids(db: Db): Promise<number[]> {
  const { rows } = await db.query<{ id: string }>('SELECT id FROM chat_messages ORDER BY id');
  return rows.map((r) => Number(r.id));
}

const limits = (days: number, bytes = 0) => ({ days, bytes });

test('chat of an open room is never removed by age', { skip: !url }, async () => {
  await withSchema(async (db) => {
    const open = await makeRoom(db, null);
    const kept = await line(db, open, 1, 400, 'old but open');
    const res = await cullClosedChat(db, limits(365));
    assert.equal(res.aged, 0);
    assert.deepEqual(await ids(db), [kept]);
  });
});

test('closed-room chat past the age limit is removed; recent kept', { skip: !url }, async () => {
  await withSchema(async (db) => {
    const closed = await makeRoom(db, 500);
    const oldLine = await line(db, closed, 1, 400, 'old');
    const newLine = await line(db, closed, 2, 10, 'recent');
    const res = await cullClosedChat(db, limits(365));
    assert.equal(res.aged, 1);
    assert.deepEqual(await ids(db), [newLine]);
    assert.ok(!(await ids(db)).includes(oldLine));
  });
});

test('size cap removes the oldest closed-room chat first and keeps the newest', { skip: !url }, async () => {
  await withSchema(async (db) => {
    const closed = await makeRoom(db, 1);
    // Random hex stays large after TOAST compression, so the cap is reached.
    const rnd = () => randomBytes(40_000).toString('hex');
    const first = await line(db, closed, 1, 3, rnd());
    await line(db, closed, 2, 2, rnd());
    const third = await line(db, closed, 3, 1, rnd());
    const res = await cullClosedChat(db, limits(0, 100_000));
    assert.ok(res.sized >= 1);
    const left = await ids(db);
    assert.ok(!left.includes(first));
    assert.ok(left.includes(third), 'newest line is kept');
    assert.ok(left.length < 3, 'the cap removed at least one line');
  });
});

test('the size cap never removes chat of open rooms', { skip: !url }, async () => {
  await withSchema(async (db) => {
    const open = await makeRoom(db, null);
    const rnd = () => randomBytes(40_000).toString('hex');
    const a = await line(db, open, 1, 3, rnd());
    const b = await line(db, open, 2, 2, rnd());
    await cullClosedChat(db, limits(0, 1000));
    assert.deepEqual(await ids(db), [a, b]);
  });
});

test('zero limits turn culling off', { skip: !url }, async () => {
  await withSchema(async (db) => {
    const closed = await makeRoom(db, 900);
    const old = await line(db, closed, 1, 800, 'x');
    const res = await cullClosedChat(db, limits(0, 0));
    assert.deepEqual(res, { aged: 0, sized: 0 });
    assert.deepEqual(await ids(db), [old]);
  });
});

test('chatLimitsFromEnv: defaults, overrides and bad values fall back', () => {
  assert.deepEqual(chatLimitsFromEnv({}), { days: 365, bytes: 2048 * 1024 * 1024 });
  assert.deepEqual(chatLimitsFromEnv({ CHAT_MAX_DAYS: '30', CHAT_MAX_MB: '1' }), { days: 30, bytes: 1024 * 1024 });
  assert.deepEqual(chatLimitsFromEnv({ CHAT_MAX_DAYS: 'abc', CHAT_MAX_MB: '-5' }), { days: 365, bytes: 2048 * 1024 * 1024 });
  assert.deepEqual(chatLimitsFromEnv({ CHAT_MAX_DAYS: '0', CHAT_MAX_MB: '0' }), { days: 0, bytes: 0 });
});
