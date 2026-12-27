// A failed room save is retried, and flush() reports the rooms it could not
// save (#196). The database is a stand-in that fails on demand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from '../db';
import { RoomManager } from './manager';

function fakeDb(failures: number) {
  const writes: { params: unknown[] }[] = [];
  let remaining = failures;
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      if (!/UPDATE rooms SET name/.test(sql)) return { rows: [] };
      writes.push({ params });
      if (remaining > 0) { remaining--; throw new Error('writes blocked'); }
      return { rows: [] };
    },
  } as unknown as Db;
  return { db, writes };
}

function roomWith(mgr: RoomManager, code: string, name: string) {
  const rec = {
    id: `id-${code}`, code, name, hostId: 'h1', settings: {}, seats: {}, game: {},
    passwordHash: null, banned: [], tableCamera: null,
  };
  (mgr as unknown as { rooms: Map<string, unknown> }).rooms.set(code, { rec, markAlive: () => false });
  return rec;
}

test('flush resolves with no failures when the room is saved', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { db, writes } = fakeDb(0);
  const mgr = new RoomManager(db, () => {}, () => {});
  roomWith(mgr, 'AAAAAA', 'Fine');
  const failed = await mgr.flush();
  assert.deepEqual(failed, []);
  assert.equal(writes.length, 1);
});

test('flush reports the rooms it could not save', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { db } = fakeDb(10);
  const mgr = new RoomManager(db, () => {}, () => {});
  roomWith(mgr, 'BBBBBB', 'Blocked');
  const failed = await mgr.flush();
  assert.deepEqual(failed, ['BBBBBB']);
});

test('a failed save is retried until it sticks, with the latest state', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { db, writes } = fakeDb(2);
  const mgr = new RoomManager(db, () => {}, () => {});
  const rec = roomWith(mgr, 'CCCCCC', 'Before');

  const saveFn = (mgr as unknown as { saveNow: (r: unknown) => Promise<boolean> }).saveNow.bind(mgr);
  assert.equal(await saveFn(rec), false, 'first attempt fails');

  rec.name = 'After';                  // a change made while the save is failing
  t.mock.timers.tick(1000);            // first retry, still blocked
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(2000);            // second retry, works
  await new Promise((r) => setImmediate(r));

  assert.equal(writes.length, 3, 'the first try and first retry failed, the second retry worked');
  assert.equal(writes[2].params[1], 'After', 'the retry that worked stores the latest name');
});
