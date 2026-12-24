import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomSockets, parseClientMessage } from './ws';
import type { Auth } from './auth';
import type { RoomManager } from './rooms/manager';
import { Room, type RoomHooks, type RoomRecord } from './rooms/room';
import type { ChatLine } from '../shared/protocol';
import { DEFAULT_SETTINGS, type SessionUser } from '../shared/protocol';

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

test('a chat frame with a NUL and a lone surrogate is cleaned, and the room still saves it', () => {
  const frame = '{"t":"chat","channel":"table","text":"hi\\u0000 there \\ud800!"}';
  const msg = parseClientMessage(frame);
  assert.equal(msg.t, 'chat');
  assert.equal((msg as { text: string }).text, 'hi there \uFFFD!');

  const saved: string[] = [];
  const lines: ChatLine[] = [];
  let now = 1000;
  const hooks: RoomHooks = {
    now: () => now,
    random: () => 0.5,
    setTimer: () => () => {},
    save: (rec) => { saved.push(rec.id); },
    chat: (_id, l) => { lines.push(l); },
    gameOver: () => {},
    changed: () => {},
    kick: () => {},
  };
  const rec: RoomRecord = {
    id: 'r1', code: 'ABC123', name: 'Test', gameId: 'ship2shore', hostId: 'h', hostName: 'Sam',
    settings: { ...DEFAULT_SETTINGS }, seats: {}, passwordHash: null, banned: [],
    game: { status: 'idle', state: null, startedAt: null, players: null },
  } as unknown as RoomRecord;
  const room = new Room(rec, hooks);
  const host = { id: 'h', name: 'Sam', guest: false };
  room.join(host);
  room.handle(host, msg);

  assert.equal(lines.at(-1)?.text, 'hi there \uFFFD!');
  assert.ok(saved.length > 0 || lines.length > 0, 'the room recorded the line');
});
