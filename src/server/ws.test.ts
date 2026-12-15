import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomSockets } from './ws';
import type { Auth } from './auth';
import type { RoomManager } from './rooms/manager';
import type { Room } from './rooms/room';
import type { SessionUser } from '../shared/protocol';

interface FakeConn {
  ws: { close(code: number, reason: string): void };
  user: SessionUser;
  alive: boolean;
}

test('password revocation closes the room socket with its own code (#151)', () => {
  const sockets = new RoomSockets({} as Auth, () => ({} as RoomManager));
  const room = {} as Room;
  const closed: { code: number; reason: string }[] = [];
  const conn: FakeConn = {
    ws: { close: (code, reason) => closed.push({ code, reason }) },
    user: { id: 'u1', name: 'Me', guest: false, admin: false },
    alive: true,
  };
  const conns = (sockets as unknown as { conns: Map<Room, Set<FakeConn>> }).conns;
  conns.set(room, new Set([conn]));

  sockets.closeUser('u1', 'Your password was changed: sign in again', 4402);
  assert.deepEqual(closed, [{ code: 4402, reason: 'Your password was changed: sign in again' }]);
  assert.equal(conns.get(room)?.size, 0);
});
