import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSession, refreshSession, saveSession, updateStoredSession, type Session } from './api';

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

/** A browser's localStorage and cookies; close() is what closing it does. */
function fakeBrowser(t: { after(fn: () => void): void }) {
  const items = new Map<string, string>();
  const cookies = new Map<string, string>();
  const g = globalThis as Record<string, unknown>;
  const names = ['localStorage', 'document', 'location'];
  const before = names.map((n) => Object.getOwnPropertyDescriptor(globalThis, n));
  const values: Record<string, unknown> = {
    localStorage: { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => { items.set(k, v); }, removeItem: (k: string) => { items.delete(k); } },
    document: {
      get cookie() { return [...cookies].map(([k, v]) => `${k}=${v}`).join('; '); },
      set cookie(c: string) { const [k, v] = c.split(';')[0].split('='); if (/Max-Age=0/.test(c)) cookies.delete(k); else cookies.set(k, v); },
    },
    location: { protocol: 'https:' },
  };
  for (const n of names) Object.defineProperty(globalThis, n, { value: values[n], configurable: true, writable: true });
  t.after(() => names.forEach((n, i) => { if (before[i]) Object.defineProperty(globalThis, n, before[i]!); else delete g[n]; }));
  return { items, cookies, close: () => cookies.clear() };
}

test('a session that isn’t kept is forgotten when the browser closes', (t) => {
  const b = fakeBrowser(t);
  saveSession({ token: 't1', user: USER, keep: false });
  assert.equal(loadSession()?.token, 't1', 'a reload or a new tab stays signed in');
  assert.ok(![...b.cookies.values()].join().includes('t1'), 'the token never goes in a cookie');
  b.close();
  assert.equal(loadSession(), null);
  assert.equal(b.items.size, 0, 'and it’s removed from the disk');
});

test('a kept session, a guest and one from before the tick box survive closing the browser', (t) => {
  const b = fakeBrowser(t);
  for (const s of [{ token: 'kept', user: USER, keep: true }, { token: 'guest', user: { ...USER, guest: true } }, { token: 'old', user: USER }]) {
    saveSession(s);
    b.close();
    assert.equal(loadSession()?.token, s.token);
  }
  saveSession(null);
  assert.equal(loadSession(), null, 'signing out ends it');
});

test('a renewed token replaces only the session it was for', (t) => {
  fakeBrowser(t);
  saveSession({ token: 'a', user: USER, keep: true });
  updateStoredSession('a', { ...USER, admin: true }, 'b');
  assert.deepEqual(loadSession(), { token: 'b', user: { ...USER, admin: true }, keep: true });
  updateStoredSession('a', USER, 'c');
  assert.equal(loadSession()?.token, 'b', 'a late answer for an older token is ignored');
  saveSession(null);
  updateStoredSession('b', USER, 'd');
  assert.equal(loadSession(), null, 'and it never signs anyone back in');
});
