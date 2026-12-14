import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refreshSession, type Session } from './api';

const USER: Session['user'] = { id: 'u1', name: 'Ada', guest: false, admin: false };

test('refreshSession returns the current user with the session token', async (t) => {
  let authorization: string | null = null;
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(input, '/api/auth/me');
    authorization = new Headers(init?.headers).get('authorization');
    return Response.json({ user: USER });
  });
  let user: Session['user'] | undefined;
  let revoked = false;
  await refreshSession('secret-token', (u) => { user = u; }, () => { revoked = true; });
  assert.deepEqual(user, USER);
  assert.equal(revoked, false);
  assert.equal(authorization, 'Bearer secret-token');
});

test('refreshSession revokes the local session when the server returns 401', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Session expired' }, { status: 401 }));
  let user: Session['user'] | undefined;
  let revoked = 0;
  await refreshSession('revoked-token', (u) => { user = u; }, () => { revoked += 1; });
  assert.equal(user, undefined);
  assert.equal(revoked, 1);
});

test('refreshSession keeps the session through temporary request failures', async (t) => {
  for (const failure of [
    async () => Response.json({ error: 'Unavailable' }, { status: 503 }),
    async () => { throw new TypeError('fetch failed'); },
  ]) {
    t.mock.method(globalThis, 'fetch', failure);
    let user: Session['user'] | undefined;
    let revoked = false;
    await refreshSession('token', (u) => { user = u; }, () => { revoked = true; });
    assert.equal(user, undefined);
    assert.equal(revoked, false);
    t.mock.restoreAll();
  }
});
