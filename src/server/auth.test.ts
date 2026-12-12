import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import bcrypt from 'bcryptjs';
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
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      if (/SELECT password_hash, username FROM users/.test(sql)) return { rows: params[0] === ME ? [row] : [] };
      if (/UPDATE users SET password_hash/.test(sql)) { row.password_hash = String(params[0]); return { rows: [], rowCount: 1 }; }
      if (/UPDATE users SET token_version = token_version \+ 1/.test(sql)) {
        if (params[0] !== ME) return { rows: [] };
        row.token_version += 1;
        return { rows: [{ token_version: row.token_version }] };
      }
      if (/SELECT id, token_version FROM users WHERE token_version > 0/.test(sql)) return { rows: row.token_version > 0 ? [{ id: ME, token_version: row.token_version }] : [] };
      return { rows: [] };
    },
  } as unknown as Db;
  return { db, row };
}

test('changing your password signs out every other session (GH #146)', async () => {
  const { db } = fakeUsers('old-password-1');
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
