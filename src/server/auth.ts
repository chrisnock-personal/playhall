// Local accounts (username + password) and guests (just a display name).
// Both get the same kind of session token; a guest's says guest: true.

import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { Db } from './db';
import type { SessionUser } from '../shared/protocol';
import { getPlatformSettings } from './platform';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { user?: SessionUser }
  }
}

const ACCOUNT_TTL = '30d';
const GUEST_TTL = '7d';
/** "Keep me logged in" ticked: this long since the last visit, because /me
 *  renews the token (at most once a day). */
const KEEP_TTL = '90d';
const KEEP_RENEW_AFTER_S = 24 * 60 * 60;
/** Not ticked: the browser forgets it when it closes, and it ends by itself
 *  within a day in any case. */
const SHORT_TTL = '1d';
/** A table camera link works for a games night, unless the host stops it first. */
const CAMERA_KEY_TTL = '12h';

export class Auth {
  /** Usernames made admin by ADMIN_USERNAMES (lower case). */
  readonly envAdmins: ReadonlySet<string>;
  /** Ids of every admin account, from the database and ADMIN_USERNAMES, so
   *  checking a session needs no query. Kept current by setAdmin(). */
  private admins = new Set<string>();
  /** Suspended accounts (#51), with the reason they're shown. */
  private suspended = new Map<string, string>();
  /** Accounts that must choose a new password first (the default admin). */
  private mustChange = new Set<string>();
  /** Each account's session version (#146), only for accounts above 0. A
   *  session token carries the version it was signed with; changing the
   *  password raises it, so every older token stops working. */
  private tokenVersions = new Map<string, number>();
  /** Called after an account's sessions were revoked, to close its open
   *  sockets too (set in index.ts). */
  onSessionsRevoked: ((userId: string) => void) | null = null;

  constructor(private db: Db, private secret: string, adminUsernames: string[] = []) {
    this.envAdmins = new Set(adminUsernames.map((u) => u.trim().toLowerCase()).filter(Boolean));
  }

  /** Names in ADMIN_USERNAMES with no account yet: they get nothing until they're
   *  registered and the server is restarted (#63). */
  missingEnvAdmins: string[] = [];

  /** Read who the admins are (at startup). */
  async loadAdmins(): Promise<void> {
    const { rows } = await this.db.query<{ id: string }>(
      `SELECT id FROM users WHERE kind = 'account' AND (is_admin OR username = ANY($1))`, [[...this.envAdmins]]);
    this.admins = new Set(rows.map((r) => r.id));
    const { rows: named } = await this.db.query<{ username: string }>(`SELECT username FROM users WHERE kind = 'account' AND username = ANY($1)`, [[...this.envAdmins]]);
    this.missingEnvAdmins = [...this.envAdmins].filter((u) => !named.some((r) => r.username === u));
    const { rows: mc } = await this.db.query<{ id: string }>(`SELECT id FROM users WHERE must_change_password`);
    this.mustChange = new Set(mc.map((r) => r.id));
    const { rows: su } = await this.db.query<{ id: string; suspended_reason: string }>(`SELECT id, suspended_reason FROM users WHERE suspended_reason IS NOT NULL`);
    this.suspended = new Map(su.map((r) => [r.id, r.suspended_reason]));
    const { rows: tv } = await this.db.query<{ id: string; token_version: number }>(`SELECT id, token_version FROM users WHERE token_version > 0`);
    this.tokenVersions = new Map(tv.map((r) => [r.id, r.token_version]));
  }

  /** Sign out every session of an account (#146): raise its version in the
   *  database and the cache and close its sockets. Tokens signed afterwards
   *  carry the new version. A password hash, when given, changes in the same
   *  UPDATE so a failure cannot save it without revoking the old sessions. */
  async revokeSessions(userId: string, passwordHash?: string): Promise<void> {
    const changingPassword = passwordHash !== undefined;
    const { rows } = await this.db.query<{ token_version: number }>(
      changingPassword
        ? 'UPDATE users SET password_hash = $1, must_change_password = false, token_version = token_version + 1 WHERE id = $2 RETURNING token_version'
        : 'UPDATE users SET token_version = token_version + 1 WHERE id = $1 RETURNING token_version',
      changingPassword ? [passwordHash, userId] : [userId]);
    this.tokenVersions.set(userId, rows[0]?.token_version ?? (this.tokenVersions.get(userId) ?? 0) + 1);
    this.onSessionsRevoked?.(userId);
  }

  /** Why an account is suspended, or null. */
  suspension(userId: string): string | null {
    return this.suspended.get(userId) ?? null;
  }

  /** Update the cache after suspended_reason changed (null lifts it). */
  setSuspended(userId: string, reason: string | null): void {
    if (reason === null) this.suspended.delete(userId); else this.suspended.set(userId, reason);
  }

  /** A fresh install with no admin gets one: username "admin", password
   *  ADMIN_PASSWORD, or else a random one printed once to the log (#64; never
   *  "admin", which the first person to reach the server could claim). It must
   *  be changed at the first sign-in (user, 2026-11-16). Returns the password
   *  to print, '' when ADMIN_PASSWORD was used, or null when nothing was made. */
  async ensureDefaultAdmin(): Promise<string | null> {
    if (this.admins.size) return null;
    const { rows: taken } = await this.db.query(`SELECT 1 FROM users WHERE kind = 'account' AND username = 'admin'`);
    if (taken.length) return null;
    const given = process.env.ADMIN_PASSWORD;
    const password = given || crypto.randomBytes(12).toString('base64url');
    const hash = await bcrypt.hash(password, 11);
    const { rows } = await this.db.query<{ id: string }>(
      `INSERT INTO users (kind, username, display_name, password_hash, is_admin, must_change_password)
       VALUES ('account', 'admin', 'Admin', $1, true, true) RETURNING id`, [hash]);
    this.admins.add(rows[0].id);
    this.mustChange.add(rows[0].id);
    return given ? '' : password;
  }

  isAdmin(userId: string): boolean {
    return this.admins.has(userId);
  }

  get adminCount(): number {
    return this.admins.size;
  }

  /** Update the cache after the is_admin column changed. */
  setAdmin(userId: string, on: boolean): void {
    if (on) this.admins.add(userId); else this.admins.delete(userId);
  }

  /** `keep` is the "Keep me logged in" tick box; undefined for guests and for
   *  clients that don't ask, which get the plain account lifetime. */
  sign(user: SessionUser, keep?: boolean): string {
    const tv = this.tokenVersions.get(user.id);
    return jwt.sign({ name: user.name, guest: user.guest, ...(tv ? { tv } : {}), ...(user.guest || keep === undefined ? {} : { keep }) }, this.secret, {
      subject: user.id,
      expiresIn: user.guest ? GUEST_TTL : keep === undefined ? ACCOUNT_TTL : keep ? KEEP_TTL : SHORT_TTL,
    });
  }

  verify(token: string | null | undefined): SessionUser | null {
    if (!token) return null;
    try {
      const p = jwt.verify(token, this.secret) as jwt.JwtPayload & { name: string; guest: boolean; scope?: string; tv?: number };
      if (!p.sub || typeof p.name !== 'string' || p.scope) return null;
      // A suspended account's sessions stop working at once.
      if (this.suspended.has(p.sub)) return null;
      // So does every session signed before the password was changed (#146).
      if ((p.tv ?? 0) !== (this.tokenVersions.get(p.sub) ?? 0)) return null;
      return { id: p.sub, name: p.name, guest: !!p.guest, admin: !p.guest && this.admins.has(p.sub), ...(this.mustChange.has(p.sub) ? { mustChangePassword: true } : {}) };
    } catch {
      return null;
    }
  }

  // ---- private rooms ----
  // A correct room password gets a pass for that room and person, tied to the
  // current password: changing the password makes every old pass invalid.

  signRoomPass(userId: string, code: string, passwordHash: string): string {
    return jwt.sign({ scope: 'room-pass', room: code, pv: fingerprint(passwordHash) }, this.secret, { subject: userId, expiresIn: '7d' });
  }

  // ---- the table camera ----
  // The host's link for the device filming the board (a camera table room):
  // it names the room and the device id the room has on record, so making a
  // new link or stopping the camera invalidates it. It's not a session: it
  // can't open the room, chat or play, only ask for a camera-only LiveKit
  // token (see media.ts cameraToken).

  signCameraKey(code: string, cameraId: string): string {
    return jwt.sign({ scope: 'table-camera', room: code, cam: cameraId }, this.secret, { expiresIn: CAMERA_KEY_TTL });
  }

  verifyCameraKey(token: unknown): { code: string; cameraId: string } | null {
    if (typeof token !== 'string' || token.length > 2000) return null;
    try {
      const p = jwt.verify(token, this.secret) as jwt.JwtPayload & { scope?: string; room?: string; cam?: string };
      if (p.scope !== 'table-camera' || typeof p.room !== 'string' || typeof p.cam !== 'string') return null;
      return { code: p.room, cameraId: p.cam };
    } catch {
      return null;
    }
  }

  verifyRoomPass(token: string | null, userId: string, code: string, passwordHash: string): boolean {
    if (!token) return false;
    try {
      const p = jwt.verify(token, this.secret) as jwt.JwtPayload & { scope?: string; room?: string; pv?: string };
      return p.scope === 'room-pass' && p.sub === userId && p.room === code && p.pv === fingerprint(passwordHash);
    } catch {
      return false;
    }
  }

  requireUser = (req: Request, res: Response, next: NextFunction): void => {
    const user = this.verify(bearer(req));
    if (!user) { res.status(401).json({ error: 'Sign in first' }); return; }
    // The default admin must choose a new password before anything else.
    if (user.mustChangePassword && !/^\/api\/auth\/(password|me)\b/.test(req.originalUrl)) {
      res.status(403).json({ error: 'Choose a new password first', mustChangePassword: true }); return;
    }
    req.user = user;
    next();
  };

  /** Signed in as an admin (on its own: no need for requireUser first). */
  requireAdmin = (req: Request, res: Response, next: NextFunction): void => {
    this.requireUser(req, res, () => {
      if (!req.user!.admin) { res.status(403).json({ error: 'Only an admin can do that' }); return; }
      next();
    });
  };

  routes(): Router {
    const r = Router();
    const limiter = rateLimit(20, 60_000);

    r.post('/register', limiter, async (req, res) => {
      if (!getPlatformSettings().signupsAllowed) { res.status(403).json({ error: 'New accounts are switched off here' }); return; }
      const username = cleanUsername(req.body?.username);
      const name = cleanName(req.body?.displayName ?? req.body?.username);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!username) { res.status(400).json({ error: 'Usernames are 3-32 letters, numbers, dots, dashes or underscores' }); return; }
      if (!name) { res.status(400).json({ error: 'Pick a display name (up to 32 characters)' }); return; }
      if (password.length < 8 || password.length > 200) { res.status(400).json({ error: 'Passwords need at least 8 characters' }); return; }
      const hash = await bcrypt.hash(password, 11);
      try {
        const { rows } = await this.db.query<{ id: string }>(
          `INSERT INTO users (kind, username, display_name, password_hash) VALUES ('account', $1, $2, $3) RETURNING id`,
          [username, name, hash]);
        // ADMIN_USERNAMES never makes a new account an admin (#63): only accounts
        // that already existed when the server started.
        const user = { id: rows[0].id, name, guest: false, admin: this.admins.has(rows[0].id) };
        res.status(201).json({ token: this.sign(user, keepChoice(req.body?.keep)), user });
      } catch (err) {
        if ((err as { code?: string }).code === '23505') { res.status(409).json({ error: 'That username is taken' }); return; }
        throw err;
      }
    });

    r.post('/login', limiter, async (req, res) => {
      const username = cleanUsername(req.body?.username);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const { rows } = username
        ? await this.db.query<{ id: string; display_name: string; password_hash: string }>(
          `SELECT id, display_name, password_hash FROM users WHERE kind = 'account' AND username = $1`, [username])
        : { rows: [] };
      const row = rows[0];
      // Compare against a dummy hash when there's no such user, so timing
      // doesn't reveal which usernames exist.
      const ok = await bcrypt.compare(password, row?.password_hash ?? DUMMY_HASH);
      if (!row || !ok) { res.status(401).json({ error: 'Wrong username or password' }); return; }
      const why = this.suspended.get(row.id);
      if (why !== undefined) { res.status(403).json({ error: `This account is suspended${why ? `: ${why}` : ''}. Ask an admin.` }); return; }
      await this.db.query('UPDATE users SET last_seen_at = now() WHERE id = $1', [row.id]);
      const user = { id: row.id, name: row.display_name, guest: false, admin: this.admins.has(row.id), ...(this.mustChange.has(row.id) ? { mustChangePassword: true } : {}) };
      res.json({ token: this.sign(user, keepChoice(req.body?.keep)), user });
    });

    // Change your password (accounts). Required first for the default admin.
    r.post('/password', limiter, this.requireUser, async (req, res) => {
      const me = req.user!;
      if (me.guest) { res.status(400).json({ error: 'Guests don’t have a password' }); return; }
      const current = typeof req.body?.current === 'string' ? req.body.current : '';
      const next = typeof req.body?.next === 'string' ? req.body.next : '';
      const { rows } = await this.db.query<{ password_hash: string; username: string }>('SELECT password_hash, username FROM users WHERE id = $1', [me.id]);
      if (!rows[0] || !(await bcrypt.compare(current, rows[0].password_hash))) { res.status(403).json({ error: 'Your current password isn’t right' }); return; }
      if (next.length < 8 || next.length > 200) { res.status(400).json({ error: 'Passwords need at least 8 characters' }); return; }
      if (next === current || next.toLowerCase() === rows[0].username.toLowerCase()) { res.status(400).json({ error: 'Choose a password that isn’t your old one or your username' }); return; }
      // Sign out every session, including a stolen token (#146); this device
      // gets a fresh token below. The password and version change atomically.
      await this.revokeSessions(me.id, await bcrypt.hash(next, 11));
      this.mustChange.delete(me.id);
      const user = { id: me.id, name: me.name, guest: false, admin: this.admins.has(me.id) };
      res.json({ token: this.sign(user, sessionClaims(req).keep), user });
    });

    r.post('/guest', limiter, async (req, res) => {
      if (!getPlatformSettings().guestsAllowed) { res.status(403).json({ error: 'Guests are switched off here: sign in or create an account' }); return; }
      const name = cleanName(req.body?.displayName);
      if (!name) { res.status(400).json({ error: 'Pick a display name (up to 32 characters)' }); return; }
      const { rows } = await this.db.query<{ id: string }>(
        `INSERT INTO users (kind, display_name) VALUES ('guest', $1) RETURNING id`, [name]);
      const user = { id: rows[0].id, name, guest: true, admin: false };
      res.status(201).json({ token: this.sign(user), user });
    });

    r.get('/me', this.requireUser, async (req, res) => {
      const me = req.user!;
      // "Keep me logged in": a fresh token once the old one is a day old, so
      // it only runs out on someone who stops coming. Not for a deleted account.
      const { keep, iat } = sessionClaims(req);
      let token: string | undefined;
      if (keep && Date.now() / 1000 - (iat ?? 0) > KEEP_RENEW_AFTER_S) {
        const { rows } = await this.db.query(`SELECT 1 FROM users WHERE id = $1 AND kind = 'account'`, [me.id]);
        // Checked again after the wait: the password may have changed meanwhile.
        if (rows.length && this.verify(bearer(req))) token = this.sign(me, true);
      }
      res.json({ user: me, allowSignup: getPlatformSettings().signupsAllowed, ...(token ? { token } : {}) });
    });

    r.get('/options', (_req, res) => {
      const p = getPlatformSettings();
      res.json({ allowSignup: p.signupsAllowed, allowGuests: p.guestsAllowed });
    });

    return r;
  }
}

const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 11);

function bearer(req: Request): string | null {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7) : null;
}

/** How the session was signed. Only after requireUser: it doesn't check the signature. */
function sessionClaims(req: Request): { keep?: boolean; iat?: number } {
  const p = jwt.decode(bearer(req) ?? '');
  return p && typeof p === 'object' ? { keep: keepChoice(p.keep), iat: p.iat } : {};
}

/** The tick box as sent by the client; anything but true or false is "didn't say". */
const keepChoice = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);

const fingerprint = (hash: string) => crypto.createHash('sha256').update(hash).digest('hex').slice(0, 16);

/** A room password from a request body: null for none, or an error message. */
export function roomPassword(v: unknown): { password: string | null } | { error: string } {
  if (v === undefined || v === null || v === '') return { password: null };
  if (typeof v !== 'string' || v.length < 4 || v.length > 100) return { error: 'Room passwords are 4-100 characters' };
  return { password: v };
}

function cleanUsername(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const u = v.trim().toLowerCase();
  return /^[a-z0-9_.-]{3,32}$/.test(u) ? u : null;
}

export function cleanName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  // Drop control characters and collapse runs of whitespace.
  const n = v.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
  return n.length >= 1 && n.length <= 32 ? n : null;
}

/** A small in-memory limiter per client address. */
export function rateLimit(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip ?? 'unknown';
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) {
      hits.set(key, { n: 1, reset: now + windowMs });
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
      next();
      return;
    }
    if (++h.n > max) { res.status(429).json({ error: 'Too many tries: wait a minute' }); return; }
    next();
  };
}
