import type { SessionUser } from '../shared/protocol';

const KEY = 'playhall.session';

/** Marks "this browser is still open" for a session that isn't kept. A cookie
 *  with no end date is shared by every tab and goes when the browser closes;
 *  sessionStorage would ask again in each new tab, such as an invite link.
 *  Only the mark goes in the cookie, never the token. */
const OPEN_MARK = 'playhall_open';

export interface Session {
  token: string;
  user: SessionUser;
  /** false: forget it when the browser closes ("Keep me logged in" not
   *  ticked). Missing for guests and sessions from before the tick box, which
   *  stay until their token runs out. */
  keep?: boolean;
}

const browserStillOpen = () => document.cookie.split('; ').includes(`${OPEN_MARK}=1`);

function markBrowserOpen(on: boolean): void {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${OPEN_MARK}=${on ? '1' : ''}; Path=/; SameSite=Strict${secure}${on ? '' : '; Max-Age=0'}`;
}

export function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    const s = raw ? (JSON.parse(raw) as Session) : null;
    if (s?.keep === false && !browserStillOpen()) { localStorage.removeItem(KEY); return null; }
    return s;
  } catch {
    return null;
  }
}

export function saveSession(s: Session | null): void {
  try {
    markBrowserOpen(s?.keep === false);
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: the session lasts for this tab only */
  }
}

/** Store what /me said about the session with this token. Does nothing if the
 *  stored one has changed since: signed out, someone else, a new password. */
export function updateStoredSession(token: string, user: SessionUser, renewed?: string): void {
  const s = loadSession();
  if (s?.token === token) saveSession({ ...s, user, token: renewed ?? token });
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function api<T>(path: string, opts: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers: {
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status);
  return data as T;
}

/** Refresh the signed-in user, dropping the local session if the server revoked it. */
export async function refreshSession(
  token: string,
  onUser: (user: Session['user'], renewedToken?: string) => void,
  onRevoked: () => void,
): Promise<void> {
  try {
    const { user, token: renewed } = await api<{ user: Session['user']; token?: string }>('/auth/me', { token });
    onUser(user, renewed);
  } catch (error) {
    // A network or server error may be temporary; only a 401 ends the session.
    if (error instanceof ApiError && error.status === 401) onRevoked();
  }
}

/** The pass that opens a private room, kept per room on this device. */
export function readRoomPass(code: string): string | null {
  try { return localStorage.getItem(`playhall.pass.${code}`); } catch { return null; }
}

export function saveRoomPass(code: string, pass: string): void {
  try { localStorage.setItem(`playhall.pass.${code}`, pass); } catch { /* this tab only */ }
}

export function readPref<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`playhall.${key}`);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

export function writePref(key: string, value: unknown): void {
  try { localStorage.setItem(`playhall.${key}`, JSON.stringify(value)); } catch { /* ignore */ }
}
