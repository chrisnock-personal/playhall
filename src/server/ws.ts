// The room WebSocket: /ws?room=CODE, then a first message { t: 'hello', token,
// pass? } (the session token stays out of URLs and so out of access logs).
// One connection per open room tab. Every change in a room sends each connection its own snapshot (what a
// player may see differs from a watcher), coalesced to one send per tick.

import { loadProgression } from './progression';
import type { IncomingMessage, Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Auth } from './auth';
import { proxyUpgrade, type MediaConfig } from './media';
import type { RoomManager } from './rooms/manager';
import { RoomError, type Room } from './rooms/room';
import type { ClientMessage, ServerMessage, SessionUser } from '../shared/protocol';

/** Parse one client frame. Strings are cleaned of NUL characters and lone surrogates
 *  so the rest of the app only ever sees well-formed text. */
export function parseClientMessage(data: unknown): ClientMessage {
  return JSON.parse(String(data), (_k, v) => typeof v === 'string' ? v.replace(/\0/g, '').toWellFormed() : v);
}

interface Conn {
  ws: WebSocket;
  user: SessionUser;
  alive: boolean;
}

export class RoomSockets {
  private conns = new Map<Room, Set<Conn>>();
  private pending = new Set<Room>();
  private wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  constructor(private auth: Auth, private getManager: () => RoomManager, private media: MediaConfig | null = null) {}

  attach(server: Server): void {
    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (this.media && (url.pathname === '/rtc' || url.pathname.startsWith('/rtc/'))) { proxyUpgrade(this.media, req, socket, head); return; }
      if (url.pathname !== '/ws') { socket.destroy(); return; }
      this.wss.handleUpgrade(req, socket, head, (ws) => { void this.accept(ws, req); });
    });
    const beat = setInterval(() => {
      for (const set of this.conns.values()) for (const c of set) {
        if (!c.alive) { c.ws.terminate(); continue; }
        c.alive = false;
        c.ws.ping();
      }
    }, 30_000);
    beat.unref();
  }

  private async accept(ws: WebSocket, req: IncomingMessage): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://x');
    // Wait for the hello; keep anything sent after it until the room is ready.
    const early: string[] = [];
    const hello = await new Promise<{ token?: string; pass?: string } | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 5000);
      let got = false;
      ws.on('message', (data) => {
        if (got) { early.push(String(data)); return; }
        got = true; clearTimeout(timer);
        try { const m = JSON.parse(String(data)); resolve(m?.t === 'hello' ? m : null); } catch { resolve(null); }
      });
      ws.once('close', () => { clearTimeout(timer); resolve(null); });
    });
    // Keep collecting while the room and the player's ladder load (a database
    // round trip): a message sent straight after the hello mustn't be lost.
    ws.removeAllListeners('message');
    ws.on('message', (data) => { early.push(String(data)); });
    if (ws.readyState !== ws.OPEN) return;
    const user = this.auth.verify(typeof hello?.token === 'string' ? hello.token : null);
    if (!user || user.mustChangePassword) { ws.close(4401, 'Sign in again'); return; }
    const room = await this.getManager().get(url.searchParams.get('room') ?? '');
    if (!room) { ws.close(4404, 'No such room'); return; }
    if (room.isBanned(user.id)) { ws.close(4409, 'The host removed you from this room'); return; }
    if (!room.admitsWithoutPassword(user.id)
      && !this.auth.verifyRoomPass(typeof hello?.pass === 'string' ? hello.pass : null, user.id, room.rec.code, room.rec.passwordHash!)) {
      ws.close(4403, 'This room needs its password');
      return;
    }

    // Progression (#50): know which games this player has opened before they take a seat.
    if (!user.guest) await loadProgression(user.id).catch(() => undefined);
    if (ws.readyState !== ws.OPEN) return;
    const conn: Conn = { ws, user, alive: true };
    let set = this.conns.get(room);
    if (!set) { set = new Set(); this.conns.set(room, set); }
    set.add(conn);
    room.join(user);

    ws.on('pong', () => { conn.alive = true; });
    const onMessage = (data: unknown) => {
      let msg: ClientMessage;
      try { msg = parseClientMessage(data); } catch { return; }
      try {
        room.handle(user, msg);
      } catch (err) {
        if (err instanceof RoomError) this.send(ws, { t: 'error', message: err.message });
        else {
          console.error('[ws] handler error:', err);
          this.send(ws, { t: 'error', message: 'Something went wrong' });
        }
      }
    };
    ws.removeAllListeners('message');
    ws.on('message', onMessage);
    for (const m of early) onMessage(m);
    ws.on('close', () => {
      set!.delete(conn);
      if (set!.size === 0) this.conns.delete(room);
      room.leave(user.id);
    });
  }

  /** Called by the room manager whenever a room changes. */
  changed(room: Room): void {
    if (this.pending.has(room)) return;
    this.pending.add(room);
    queueMicrotask(() => {
      this.pending.delete(room);
      for (const c of this.conns.get(room) ?? []) {
        this.send(c.ws, { t: 'snapshot', snapshot: room.snapshotFor(c.user.id) });
      }
    });
  }

  /** Disconnect one person (the host removed them). */
  kick(room: Room, userId: string, reason: string): void {
    const set = this.conns.get(room);
    for (const c of [...(set ?? [])]) if (c.user.id === userId) { set!.delete(c); c.ws.close(4409, reason.slice(0, 120)); }
  }

  /** Disconnect someone from every room (their account was suspended). */
  closeUser(userId: string, reason: string, code = 4401): void {
    for (const set of this.conns.values()) for (const c of [...set]) if (c.user.id === userId) { set.delete(c); c.ws.close(code, reason.slice(0, 120)); }
  }

  /** Disconnect everyone from a room that has been closed. */
  closeRoom(room: Room, byAdmin = false): void {
    for (const c of this.conns.get(room) ?? []) c.ws.close(byAdmin ? 4411 : 4410, byAdmin ? 'An admin closed this room' : 'The host closed this room');
    this.conns.delete(room);
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }
}
