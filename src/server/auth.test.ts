import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import express from 'express';
import type { Db } from './db';
import { Auth } from './auth';

const SECRET = 'test-only-secret-0123456789abcdef0123456789';
const ME = '00000000-0000-0000-0000-00000000000a';
const OTHER = '00000000-0000-0000-0000-00000000000b';

/** Just enough of the users table for a password change: one account's hash
 *  and session version. */
function fakeUsers(password: string) {
  const row = { password_hash: bcrypt.hashSync(password, 4), username: 'me', token_version: 0 };
  const updates: string[] = [];
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      if (/SELECT password_hash, username FROM users/.test(sql)) return { rows: params[0] === ME ? [row] : [] };
      if (/UPDATE users SET password_hash/.test(sql)) {
        updates.push(sql);
        if (params[1] !== ME) return { rows: [] };
        row.password_hash = String(params[0]);
        row.token_version += 1;
        return { rows: [{ token_version: row.token_version }], rowCount: 1 };
      }
      if (/UPDATE users SET token_version = token_version \+ 1/.test(sql)) {
        updates.push(sql);
        if (params[0] !== ME) return { rows: [] };
        row.token_version += 1;
        return { rows: [{ token_version: row.token_version }] };
      }
      if (/SELECT id, token_version FROM users WHERE token_version > 0/.test(sql)) return { rows: row.token_version > 0 ? [{ id: ME, token_version: row.token_version }] : [] };
      return { rows: [] };
    },
  } as unknown as Db;
  return { db, row, updates };
}

test('changing your password signs out every other session with one UPDATE (GH #146, #151)', async () => {
  const { db, updates } = fakeUsers('old-password-1');
  const auth = new Auth(db, SECRET);
  await auth.loadAdmins();
  const closed: string[] = [];
  auth.onSessionsRevoked = (id) => closed.push(id);

  const me = { id: ME, name: 'Me', guest: false, admin: false };
  const stolen = auth.sign(me);      // another device, or a stolen token
  const here = auth.sign(me);        // the device changing the password
  const someoneElse = auth.sign({ id: OTHER, name: 'Other', guest: false, admin: false });
  assert.ok(auth.verify(stolen), 'works before the change');

  const app = express();
  app.use(express.json());
  app.use('/auth', auth.routes());
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/auth`;
  try {
    const res = await fetch(url + '/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${here}` },
      body: JSON.stringify({ current: 'old-password-1', next: 'new-password-2' }),
    });
    assert.equal(res.status, 200);
    const { token } = await res.json() as { token: string };

    assert.equal(auth.verify(stolen), null, 'an older session stops working at once');
    assert.equal(auth.verify(here), null, 'so does the old token on this device');
    assert.equal(auth.verify(token)?.id, ME, 'the token from the change works');
    assert.equal(auth.verify(someoneElse)?.id, OTHER, 'other accounts are not affected');
    assert.deepEqual(closed, [ME], 'open sockets are closed too');
    assert.equal(updates.length, 1, 'the password and session version change together');
    assert.match(updates[0], /password_hash = \$1, must_change_password = false, token_version = token_version \+ 1/);
    const me401 = await fetch(url + '/me', { headers: { Authorization: `Bearer ${stolen}` } });
    assert.equal(me401.status, 401, 'the API refuses the old token');

    // After a restart the version comes from the database.
    const restarted = new Auth(db, SECRET);
    await restarted.loadAdmins();
    assert.equal(restarted.verify(stolen), null, 'still refused after a restart');
    assert.equal(restarted.verify(token)?.id, ME);
    assert.equal(restarted.verify(restarted.sign(me))?.id, ME, 'a new sign-in works');
  } finally {
    server.close();
  }
});

test('a failed password UPDATE leaves the old password and sessions intact (#151)', async () => {
  const { db, row, updates } = fakeUsers('old-password-1');
  const auth = new Auth(db, SECRET);
  await auth.loadAdmins();
  const token = auth.sign({ id: ME, name: 'Me', guest: false, admin: false });
  const oldHash = row.password_hash;
  const query = db.query.bind(db);
  db.query = (async (sql: string, params?: unknown[]) => {
    if (/UPDATE users SET password_hash/.test(sql)) throw new Error('database refused the update');
    return query(sql, params);
  }) as Db['query'];
  let closed = 0;
  auth.onSessionsRevoked = () => { closed += 1; };

  await assert.rejects(auth.revokeSessions(ME, 'new-password-hash'), /refused the update/);
  assert.equal(row.password_hash, oldHash);
  assert.equal(row.token_version, 0);
  assert.equal(updates.length, 0);
  assert.equal(closed, 0);
  assert.equal(auth.verify(token)?.id, ME, 'the old session is not revoked by a failed update');
});

test('a wrong current password changes nothing (GH #146)', async () => {
  const { db, row } = fakeUsers('old-password-1');
  const auth = new Auth(db, SECRET);
  await auth.loadAdmins();
  const token = auth.sign({ id: ME, name: 'Me', guest: false, admin: false });
  const app = express();
  app.use(express.json());
  app.use('/auth', auth.routes());
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/auth`;
  try {
    const res = await fetch(url + '/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ current: 'not-my-password', next: 'new-password-2' }),
    });
    assert.equal(res.status, 403);
    assert.equal(row.token_version, 0);
    assert.equal(auth.verify(token)?.id, ME, 'sessions stay signed in');
  } finally {
    server.close();
  }
});

/** Seconds a token lasts, from its own dates. */
const lifetime = (token: string) => { const p = jwt.decode(token) as jwt.JwtPayload; return p.exp! - p.iat!; };
const DAY = 86_400;

/** The auth routes on a real port, with one account (ME, "old-password-1"). */
async function serve(run: (url: string, auth: Auth, account: { exists: boolean }) => Promise<void>) {
  const { db } = fakeUsers('old-password-1');
  const account = { exists: true };
  const hash = bcrypt.hashSync('old-password-1', 4);
  const query = db.query.bind(db);
  db.query = (async (sql: string, params?: unknown[]) => {
    if (/SELECT id, display_name, password_hash FROM users/.test(sql)) return { rows: [{ id: ME, display_name: 'Me', password_hash: hash }] };
    if (/INSERT INTO users/.test(sql)) return { rows: [{ id: OTHER }] };
    if (/SELECT 1 FROM users WHERE id = \$1/.test(sql)) return { rows: account.exists ? [{}] : [] };
    return query(sql, params);
  }) as Db['query'];
  const auth = new Auth(db, SECRET);
  await auth.loadAdmins();
  const app = express();
  app.use(express.json());
  app.use('/auth', auth.routes());
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/auth`, auth, account); } finally { server.close(); }
}

const post = async (url: string, body: unknown, token?: string) => {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  return await res.json() as { token: string };
};
const me = async (url: string, token: string) => {
  const res = await fetch(url + '/me', { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, body: await res.json() as { token?: string; user?: { id: string } } };
};

test('"Keep me logged in" sets how long a sign-in lasts', async () => {
  await serve(async (url) => {
    const login = { username: 'mia', password: 'old-password-1' };
    assert.equal(lifetime((await post(url + '/login', { ...login, keep: true })).token), 90 * DAY);
    assert.equal(lifetime((await post(url + '/login', { ...login, keep: false })).token), DAY);
    assert.equal(lifetime((await post(url + '/login', login)).token), 30 * DAY, 'a client that doesn’t say');
    assert.equal(lifetime((await post(url + '/login', { ...login, keep: 'yes' })).token), 30 * DAY, 'only true or false count');
    const reg = { username: 'new.one', password: 'a-password-1' };
    assert.equal(lifetime((await post(url + '/register', { ...reg, keep: true })).token), 90 * DAY);
    assert.equal(lifetime((await post(url + '/register', { ...reg, keep: false })).token), DAY);
    assert.equal(lifetime((await post(url + '/guest', { displayName: 'Gus', keep: true })).token), 7 * DAY, 'guests are not kept');
  });
});

test('a kept session is renewed on a visit, at most once a day', async (t) => {
  await serve(async (url, auth, account) => {
    const user = { id: ME, name: 'Me', guest: false, admin: false };
    const signedAgo = (seconds: number, keep?: boolean) => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() - seconds * 1000 });
      try { return auth.sign(user, keep); } finally { t.mock.timers.reset(); }
    };
    assert.equal((await me(url, signedAgo(60, true))).body.token, undefined, 'still fresh');

    const old = signedAgo(80 * DAY, true);
    const renewed = (await me(url, old)).body.token;
    assert.ok(renewed, 'an old one is renewed');
    assert.equal(lifetime(renewed), 90 * DAY);
    assert.equal(auth.verify(renewed)?.id, ME);
    assert.ok(auth.verify(old), 'other tabs keep working');

    assert.equal((await me(url, signedAgo(91 * DAY, true))).status, 401, 'too long away: sign in again');
    assert.equal((await me(url, signedAgo(23 * 3600, false))).body.token, undefined, 'not ticked: never renewed');
    assert.equal((await me(url, signedAgo(25 * 3600, false))).status, 401, 'not ticked: ends after a day');
    assert.equal((await me(url, signedAgo(20 * DAY))).body.token, undefined, 'signed in before the tick box');

    account.exists = false;
    assert.equal((await me(url, old)).body.token, undefined, 'a deleted account isn’t renewed');
    account.exists = true;

    // A new password ends kept sessions too, and this device keeps its choice.
    const kept = (await post(url + '/password', { current: 'old-password-1', next: 'new-password-2' }, old)).token;
    assert.equal(lifetime(kept), 90 * DAY);
    assert.equal((await me(url, old)).status, 401);
    assert.equal((await me(url, renewed)).status, 401);
    const short = auth.sign(user, false);
    assert.equal(lifetime((await post(url + '/password', { current: 'new-password-2', next: 'new-password-3' }, short)).token), DAY);
  });
});
