// Platform settings (#/admin): the admin's page for the whole Playhall.
// Everyone's own settings (devices, theme) are on #/settings.
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { api, ApiError, type Session } from '../api';
import { AppBar } from '../AppBar';
import {
  AI_SECONDS_CHOICES, MOVE_SECONDS_CHOICES, REPORT_REASONS, WATCHER_DELAY_CHOICES,
  type AdminCert, type AdminReport, type AdminOverview, type AdminRoom, type AdminUser, type PlatformPatch, type PlatformSettings,
} from '../../shared/platform';
import { useGames } from '../useGames';
import { DEFAULT_LADDER, MAX_TIERS, type Ladder } from '../../shared/progression';
import './admin.css';

const MOVE_LABEL: Record<number, string> = { 0: 'No limit', 15: '15 seconds a move', 30: '30 seconds a move', 60: '1 minute a move', 120: '2 minutes a move', 300: '5 minutes a move' };
const DELAY_LABEL: Record<number, string> = { 0: 'None: watchers see it live', 15: '15 seconds', 30: '30 seconds', 60: '1 minute', 120: '2 minutes' };
const STATUS: Record<AdminRoom['status'], string> = { idle: 'Waiting', playing: 'In play', over: 'Between games' };

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function Admin({ session, onSignOut }: { session: Session; onSignOut(): void }) {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    api<AdminOverview>('/admin', { token: session.token })
      .then(setOverview)
      .catch((e) => { if (e instanceof ApiError && e.status === 403) setDenied(true); else setProblem((e as Error).message); });
  }, [session.token]);

  return (
    <div className="page">
      <AppBar session={session} onSignOut={onSignOut} active="admin" />
      <main className="settings-page admin-page">
        <h1>Platform settings</h1>
        {denied ? (
          <section className="settings-card"><p>Only an admin can open this page. Your own settings are on the <a href="#/settings">Settings</a> page.</p></section>
        ) : problem ? (
          <p className="form-error" role="alert">{problem}</p>
        ) : !overview ? (
          <p className="muted">Loading…</p>
        ) : (
          <>
            <p className="muted">These apply to everyone on this Playhall. Your own microphone, camera and theme are on the <a href="#/settings">Settings</a> page.</p>
            <SettingsCards session={session} overview={overview} onSettings={(settings) => setOverview({ ...overview, settings })} />
            <CertCard session={session} cert={overview.tls} onCert={(tls) => setOverview({ ...overview, tls })} />
            <LadderEditor session={session} ladder={overview.settings.progression} onSettings={(settings) => setOverview({ ...overview, settings })} />
            <ReportsCard session={session} />
            <UsersCard session={session} envAdmins={overview.envAdmins} />
            <RoomsCard session={session} />
          </>
        )}
      </main>
    </div>
  );
}

// ---- settings ------------------------------------------------------------

function SettingsCards({ session, overview, onSettings }: { session: Session; overview: AdminOverview; onSettings(s: PlatformSettings): void }) {
  const s = overview.settings;
  // Which card the last save was on, so "Saved" shows next to it.
  const [status, setStatus] = useState<{ card: string; text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [whisperInput, setWhisperInput] = useState(s.whisperUrl);
  useEffect(() => { setWhisperInput(s.whisperUrl); }, [s.whisperUrl]);
  const whisperDirty = whisperInput.trim().replace(/\/+$/, '') !== s.whisperUrl;

  const save = async (card: string, patch: PlatformPatch) => {
    setBusy(true);
    setStatus(null);
    try {
      const r = await api<{ settings: PlatformSettings }>('/admin/settings', { method: 'PUT', token: session.token, body: patch });
      onSettings(r.settings);
      setStatus({ card, text: 'Saved' });
    } catch (e) {
      setStatus({ card, text: (e as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  };

  const check = (card: string, key: 'signupsAllowed' | 'guestsAllowed' | 'voiceVideoAllowed' | 'transcriptsAllowed', label: string, hint: string) => (
    <label className="check admin-check">
      <input type="checkbox" checked={s[key]} disabled={busy} onChange={(e) => save(card, { [key]: e.target.checked })} />
      <span><span>{label}</span><span className="hint">{hint}</span></span>
    </label>
  );

  const saved = (card: string) => status?.card === card && <p className={status.error ? 'form-error' : 'admin-saved'} role="status">{status.text}</p>;

  return (
    <>
      <section className="settings-card" aria-labelledby="adm-access">
        <h2 id="adm-access">Who can come in</h2>
        {check('access', 'signupsAllowed', 'People can create accounts', 'Off: only people who already have an account can sign in.')}
        {check('access', 'guestsAllowed', 'People can join as guests', 'Guests come in with just a name. They can watch and, where the room allows, play, but can’t host.')}
        {saved('access')}
      </section>

      <section className="settings-card" aria-labelledby="adm-voice">
        <h2 id="adm-voice">Voice and video</h2>
        <p className={overview.media.configured ? 'admin-ok' : 'muted'}>
          {overview.media.configured
            ? <>The voice server (LiveKit) is set up at <code>{overview.media.url}</code>.</>
            : <>The voice server (LiveKit) isn’t set up, so voice and video can’t work whatever this says. Set <code>LIVEKIT_URL</code>, <code>LIVEKIT_API_KEY</code> and <code>LIVEKIT_API_SECRET</code> (see the README).</>}
        </p>
        {check('voice', 'voiceVideoAllowed', 'Voice and video in rooms', 'Off: nobody can start talking or show their camera, and the voice controls are hidden for anyone who opens a room from now on. People already in a call stay in it until they leave.')}
        {check('voice', 'transcriptsAllowed', 'Rooms can keep transcripts', 'Written records of what’s said in voice, where a room turns them on.')}
        <form className="admin-grid" onSubmit={(e) => { e.preventDefault(); save('voice', { whisperUrl: whisperInput.trim() }); }}>
          <label className="field"><span>Transcription server (Whisper)</span>
            <input value={whisperInput} onChange={(e) => setWhisperInput(e.target.value)} placeholder="http://host.containers.internal:8090" spellCheck={false} />
          </label>
          <div className="row">
            <button className="btn small primary" disabled={busy || !whisperDirty}>Save transcription server</button>
          </div>
        </form>
        {saved('voice')}
      </section>

      <section className="settings-card" aria-labelledby="adm-rooms">
        <h2 id="adm-rooms">New rooms</h2>
        <p className="muted">What a new room starts with. The host can still change these in the room; rooms that already exist keep theirs.</p>
        <div className="admin-grid">
          <label className="field"><span>Move timer</span>
            <select value={s.roomDefaults.moveSeconds} disabled={busy} onChange={(e) => save('rooms', { roomDefaults: { moveSeconds: Number(e.target.value) } })}>
              {MOVE_SECONDS_CHOICES.map((v) => <option key={v} value={v}>{MOVE_LABEL[v]}</option>)}
            </select>
          </label>
          <label className="field"><span>Delay for watchers</span>
            <select value={s.roomDefaults.watcherDelay} disabled={busy} onChange={(e) => save('rooms', { roomDefaults: { watcherDelay: Number(e.target.value) } })}>
              {WATCHER_DELAY_CHOICES.map((v) => <option key={v} value={v}>{DELAY_LABEL[v]}</option>)}
            </select>
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={s.roomDefaults.ranked} disabled={busy} onChange={(e) => save('rooms', { roomDefaults: { ranked: e.target.checked } })} />
          Games count for the leaderboards (off: new rooms start casual)
        </label>
        {saved('rooms')}
      </section>

      <section className="settings-card" aria-labelledby="adm-games">
        <h2 id="adm-games">Games</h2>
        <fieldset className="field">
          <legend>Letterworks word list</legend>
          <label className="check"><input type="radio" name="wordlist" checked={s.letterworksWordList === 'full'} readOnly /> Full: every word in the dictionary</label>
          <label className="check admin-coming"><input type="radio" name="wordlist" disabled /> Family: no rude words (coming)</label>
        </fieldset>
      </section>

      <AiCard session={session} ai={s.aiPlayers} busy={busy} save={(patch) => save('ai', { aiPlayers: patch })} saved={saved('ai')} />
    </>
  );
}

// ---- AI players (#32) ----------------------------------------------------

function AiCard({ session, ai, busy, save, saved }: {
  session: Session; ai: PlatformSettings['aiPlayers']; busy: boolean; save(patch: Partial<PlatformSettings['aiPlayers']>): Promise<void>; saved: ReactNode;
}) {
  const [url, setUrl] = useState(ai.url);
  const [model, setModel] = useState(ai.model);
  const [check, setCheck] = useState<{ ok: boolean; message: string } | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => { setUrl(ai.url); setModel(ai.model); }, [ai.url, ai.model]);
  const dirty = url.trim() !== ai.url || model.trim() !== ai.model;
  const test = async () => {
    setChecking(true); setCheck(null);
    try { setCheck(await api<{ ok: boolean; message: string }>('/admin/ai/check', { method: 'POST', token: session.token, body: {} })); }
    catch (e) { setCheck({ ok: false, message: (e as Error).message }); }
    finally { setChecking(false); }
  };
  return (
    <section className="settings-card" aria-labelledby="adm-ai">
      <h2 id="adm-ai">AI players</h2>
      <p className="muted">A language model on a server you run plays a seat, talks at the table and bluffs (Ship2Shore so far). Playhall only ever asks the server named here; nothing is sent anywhere else. If the model is slow or answers something it can’t play, the computer player’s own rules make the move.</p>
      <label className="check admin-check">
        <input type="checkbox" checked={ai.enabled} disabled={busy} onChange={(e) => save({ enabled: e.target.checked })} />
        <span><span>Hosts can add AI players</span><span className="hint">Off: only the ordinary computer players are offered.</span></span>
      </label>
      <form className="admin-grid" onSubmit={(e) => { e.preventDefault(); save({ url: url.trim(), model: model.trim() }); }}>
        <label className="field"><span>Model server (Ollama)</span>
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://host.containers.internal:11434" spellCheck={false} />
        </label>
        <label className="field"><span>Model</span>
          <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="llama3.1:8b" spellCheck={false} />
        </label>
        <label className="field"><span>Time for a move</span>
          <select value={ai.seconds} disabled={busy} onChange={(e) => save({ seconds: Number(e.target.value) })}>
            {AI_SECONDS_CHOICES.map((v) => <option key={v} value={v}>{v} seconds</option>)}
          </select>
        </label>
        <div className="row">
          <button className="btn small primary" disabled={busy || !dirty}>Save the server and model</button>
          <button type="button" className="btn small" disabled={checking || dirty || !ai.url} onClick={test}>{checking ? 'Checking\u2026' : 'Check the server'}</button>
        </div>
      </form>
      {check && <p className={check.ok ? 'admin-ok' : 'form-error'} role="status">{check.message}</p>}
      {saved}
    </section>
  );
}

// ---- TLS certificate -----------------------------------------------------

function CertCard({ session, cert, onCert }: { session: Session; cert: AdminCert | null; onCert(c: AdminCert): void }) {
  const [certPem, setCertPem] = useState('');
  const [keyPem, setKeyPem] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);

  const load = (set: (v: string) => void) => async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) set(await f.text());
  };

  const upload = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      const r = await api<{ tls: AdminCert }>('/admin/tls', { method: 'PUT', token: session.token, body: { cert: certPem, key: keyPem } });
      onCert(r.tls);
      setCertPem(''); setKeyPem('');
      setStatus({ text: 'The new certificate is in use now. Reload the page to see it in the browser.' });
    } catch (err) {
      setStatus({ text: (err as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="settings-card" aria-labelledby="adm-tls">
      <h2 id="adm-tls">HTTPS certificate</h2>
      {!cert ? (
        <p className="muted">This server runs plain HTTP (<code>TLS=off</code>), so there’s no certificate here. If a proxy in front of it does HTTPS, its certificate is set up there.</p>
      ) : (
        <>
          <dl className="admin-cert">
            <dt>For</dt><dd>{cert.subject.replace(/\n/g, ', ')}</dd>
            <dt>Issued by</dt><dd>{cert.selfSigned ? 'Itself (self-signed: each browser has to be told to trust it once)' : cert.issuer.replace(/\n/g, ', ')}</dd>
            <dt>Valid</dt><dd>{day(cert.validFrom)} to {day(cert.validTo)}{cert.expired && <span className="pill warn admin-pill">Expired</span>}</dd>
            <dt>SHA-256 fingerprint</dt><dd className="admin-mono">{cert.fingerprint256}</dd>
          </dl>
          <form className="admin-upload" onSubmit={upload}>
            <h3>Use a different certificate</h3>
            <p className="muted">For example one for your domain from Let’s Encrypt. You need two files: the certificate with any intermediate certificates after it (often called <code>fullchain.pem</code>), and its private key (<code>privkey.pem</code>). It takes effect straight away, with no restart. The key is kept on the server and never shown again.</p>
            <label className="field"><span>Certificate (PEM)</span>
              <input type="file" accept=".pem,.crt,.cer,.txt" onChange={load(setCertPem)} />
              <textarea value={certPem} onChange={(e) => setCertPem(e.target.value)} rows={4} spellCheck={false} placeholder="-----BEGIN CERTIFICATE-----" aria-label="Certificate text" />
            </label>
            <label className="field"><span>Private key (PEM)</span>
              <input type="file" accept=".pem,.key,.txt" onChange={load(setKeyPem)} />
              <textarea value={keyPem} onChange={(e) => setKeyPem(e.target.value)} rows={4} spellCheck={false} placeholder="-----BEGIN PRIVATE KEY-----" aria-label="Private key text" autoComplete="off" />
            </label>
            {status && <p className={status.error ? 'form-error' : 'admin-saved'} role={status.error ? 'alert' : 'status'}>{status.text}</p>}
            <div className="row"><button className="btn primary" disabled={busy || !certPem.trim() || !keyPem.trim()}>Check and use it</button></div>
          </form>
        </>
      )}
    </section>
  );
}

// ---- accounts ------------------------------------------------------------

function UsersCard({ session, envAdmins }: { session: Session; envAdmins: string[] }) {
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [filter, setFilter] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    api<{ users: AdminUser[] }>('/admin/users', { token: session.token }).then((r) => setUsers(r.users)).catch((e) => setError((e as Error).message));
  }, [session.token]);
  useEffect(refresh, [refresh]);

  const setLadder = async (u: AdminUser, progression: boolean) => {
    setError(null);
    try {
      await api(`/admin/users/${u.id}/progression`, { method: 'PUT', token: session.token, body: { progression } });
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const [suspending, setSuspending] = useState<{ id: string; reason: string } | null>(null);
  const suspend = async (u: AdminUser, reason: string | null) => {
    setError(null);
    try {
      await api(`/admin/users/${u.id}/suspend`, { method: 'PUT', token: session.token, body: { reason } });
      setSuspending(null);
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const setAdmin = async (u: AdminUser, admin: boolean) => {
    setError(null);
    setConfirm(null);
    try {
      await api(`/admin/users/${u.id}/admin`, { method: 'PUT', token: session.token, body: { admin } });
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const q = filter.trim().toLowerCase();
  const shown = (users ?? []).filter((u) => !q || u.username.includes(q) || u.name.toLowerCase().includes(q));

  return (
    <section className="settings-card" aria-labelledby="adm-users">
      <h2 id="adm-users">Accounts</h2>
      <p className="muted">Admins can open this page. Guests can’t be admins.{envAdmins.length > 0 && <> Admins named in the server’s <code>ADMIN_USERNAMES</code> ({envAdmins.join(', ')}) can only be removed there.</>}</p>
      <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find by name or username" aria-label="Find an account" />
      {error && <p className="form-error" role="alert">{error}</p>}
      {!users ? <p className="muted">Loading…</p> : (
        <div className="admin-table-wrap">
          <table className="admin-table admin-cards">
            <thead><tr><th>Name</th><th>Username</th><th>Joined</th><th className="num">Games</th><th>Ladder</th><th>Admin</th><th>Suspend</th></tr></thead>
            <tbody>
              {shown.map((u) => (
                <tr key={u.id}>
                  <td><a href={`#/players/${u.id}`}>{u.name}</a>{u.id === session.user.id && <span className="muted"> (you)</span>}</td>
                  <td className="admin-mono">{u.username}</td>
                  <td>{day(u.createdAt)}</td>
                  <td className="num">{u.played}</td>
                  <td>
                    {u.admin ? <span className="muted">–</span> : (
                      <label className="check" title="On the ladder, they can play and host only the games they've unlocked">
                        <input type="checkbox" checked={u.progression} onChange={(e) => setLadder(u, e.target.checked)} aria-label={`${u.name} on the progression ladder`} /> {u.progression ? 'On' : 'Off'}
                      </label>
                    )}
                  </td>
                  <td>
                    {u.envAdmin ? <span className="pill">Admin (server setting)</span>
                      : !u.admin ? <button className="btn tiny" onClick={() => setAdmin(u, true)}>Make admin</button>
                      : confirm === u.id ? (
                        <span className="admin-confirm">
                          <span>{u.id === session.user.id ? 'Stop being an admin?' : `Remove ${u.name} as admin?`}</span>
                          <button className="btn tiny danger" onClick={() => setAdmin(u, false)}>Yes, remove</button>
                          <button className="btn tiny" onClick={() => setConfirm(null)}>Keep</button>
                        </span>
                      ) : <span className="admin-confirm"><span className="pill role-player">Admin</span><button className="btn tiny" onClick={() => setConfirm(u.id)}>Remove</button></span>}
                  </td>
                  <td>
                    {u.suspended !== null ? (
                      <span className="admin-confirm"><span className="pill warn" title={u.suspended}>Suspended</span><button className="btn tiny" onClick={() => suspend(u, null)}>Lift</button></span>
                    ) : u.admin || u.id === session.user.id ? <span className="muted">–</span> : suspending?.id === u.id ? (
                      <span className="admin-confirm">
                        <input value={suspending.reason} maxLength={200} placeholder="Why (they’ll see it)" onChange={(e) => setSuspending({ id: u.id, reason: e.target.value })} />
                        <button className="btn tiny danger" onClick={() => suspend(u, suspending.reason)}>Suspend</button>
                        <button className="btn tiny" onClick={() => setSuspending(null)}>Cancel</button>
                      </span>
                    ) : <button className="btn tiny" onClick={() => setSuspending({ id: u.id, reason: '' })}>Suspend</button>}
                  </td>
                </tr>
              ))}
              {shown.length === 0 && <tr><td colSpan={7} className="muted">No accounts match.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ---- rooms ---------------------------------------------------------------

function RoomsCard({ session }: { session: Session }) {
  const [rooms, setRooms] = useState<AdminRoom[] | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    api<{ rooms: AdminRoom[] }>('/admin/rooms', { token: session.token }).then((r) => setRooms(r.rooms)).catch((e) => setError((e as Error).message));
  }, [session.token]);
  useEffect(refresh, [refresh]);

  const close = async (code: string) => {
    setError(null);
    setConfirm(null);
    try {
      await api(`/admin/rooms/${code}`, { method: 'DELETE', token: session.token });
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <section className="settings-card" aria-labelledby="adm-roomlist">
      <div className="admin-head"><h2 id="adm-roomlist">Rooms</h2><button className="btn tiny" onClick={refresh}>Refresh</button></div>
      <p className="muted">Every open room, including ones only reachable by invite link. Closing a room sends everyone in it back to the lobby; finished games stay in the results.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!rooms ? <p className="muted">Loading…</p> : rooms.length === 0 ? <p className="muted">No rooms are open.</p> : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>Room</th><th>Game</th><th>Host</th><th className="num">In it now</th><th>Last active</th><th /></tr></thead>
            <tbody>
              {rooms.map((r) => (
                <tr key={r.code}>
                  <td>
                    <a href={`#/r/${r.code}`}>{r.name}</a>
                    <span className="admin-tags">
                      <span className="pill">{STATUS[r.status]}</span>
                      {!r.listed && <span className="pill">Invite only</span>}
                      {r.locked && <span className="pill">Password</span>}
                    </span>
                  </td>
                  <td>{r.gameName}</td>
                  <td>{r.hostName}</td>
                  <td className="num" title={`${r.seated} of ${r.seats} seats taken`}>{r.present}</td>
                  <td>{when(r.updatedAt)}</td>
                  <td>
                    {confirm === r.code ? (
                      <span className="admin-confirm">
                        <span>Close {r.name}{r.present ? ` with ${r.present} ${r.present === 1 ? 'person' : 'people'} in it` : ''}?</span>
                        <button className="btn tiny danger" onClick={() => close(r.code)}>Yes, close it</button>
                        <button className="btn tiny" onClick={() => setConfirm(null)}>Keep it open</button>
                      </span>
                    ) : <button className="btn tiny" onClick={() => setConfirm(r.code)}>Close room</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ReportsCard({ session }: { session: Session }) {
  const [data, setData] = useState<{ reports: AdminReport[]; open: number } | null>(null);
  const [all, setAll] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    api<{ reports: AdminReport[]; open: number }>(`/admin/reports${all ? '?all=1' : ''}`, { token: session.token }).then(setData).catch((e) => setError((e as Error).message));
  }, [session.token, all]);
  useEffect(refresh, [refresh]);

  const resolve = async (id: string, resolved: boolean) => {
    setError(null);
    try {
      await api(`/admin/reports/${id}`, { method: 'PUT', token: session.token, body: resolved ? { note: notes[id] ?? '' } : { resolved: false } });
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <section className="settings-card" aria-labelledby="adm-reports">
      <div className="admin-head">
        <h2 id="adm-reports">Reports{data?.open ? ` (${data.open} open)` : ''}</h2>
        <span className="row">
          <label className="muted small"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show dealt with</label>
          <button className="btn tiny" onClick={refresh}>Refresh</button>
        </span>
      </div>
      <p className="muted">Players can report a room or a person in it. Each report keeps the room’s recent chat. Hosts can remove people from their own rooms; you can close any room from the Rooms card below.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!data ? <p className="muted">Loading…</p> : data.reports.length === 0 ? <p className="muted">{all ? 'No reports yet.' : 'No open reports.'}</p> : data.reports.map((r) => (
        <div key={r.id} className="admin-report">
          <div><strong>{r.target ?? 'The room'}</strong> in <a href={`#/r/${r.roomCode}`}>{r.roomName}</a> · {REPORT_REASONS[r.reason]}</div>
          <div className="meta">Reported by {r.reporter} · {when(r.createdAt)}</div>
          {r.details && <div>“{r.details}”</div>}
          {r.chat.length > 0 && (
            <details>
              <summary>The room’s chat before the report ({r.chat.length} lines)</summary>
              {r.chat.map((l, i) => <p key={i} className="chat-line"><span className="muted">{new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} {l.channel === 'table' ? '' : `(${l.channel}) `}</span><strong>{l.name}</strong>: {l.text}</p>)}
            </details>
          )}
          {r.resolved ? (
            <div className="row"><span className="meta">Dealt with by {r.resolved.by} · {when(r.resolved.at)}{r.resolved.note ? `: ${r.resolved.note}` : ''}</span>
              <button className="btn tiny" onClick={() => resolve(r.id, false)}>Reopen</button></div>
          ) : (
            <div className="row">
              <input placeholder="A note (optional): what you did" value={notes[r.id] ?? ''} maxLength={500} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} />
              <button className="btn tiny primary" onClick={() => resolve(r.id, true)}>Mark as dealt with</button>
              {r.targetId && <button className="btn tiny danger" onClick={async () => {
                setError(null);
                try {
                  await api(`/admin/users/${r.targetId}/suspend`, { method: 'PUT', token: session.token, body: { reason: notes[r.id] || REPORT_REASONS[r.reason] } });
                  await api(`/admin/reports/${r.id}`, { method: 'PUT', token: session.token, body: { note: `Suspended ${r.target}${notes[r.id] ? `: ${notes[r.id]}` : ''}` } });
                  refresh();
                } catch (e) { setError((e as Error).message); }
              }}>Suspend {r.target}</button>}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}

// ---- progression (#50) ---------------------------------------------------

function LadderEditor({ session, ladder, onSettings }: { session: Session; ladder: Ladder; onSettings(s: PlatformSettings): void }) {
  const games = useGames();
  const [draft, setDraft] = useState<Ladder>(ladder);
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setDraft(ladder); }, [ladder]);
  const name = (id: string) => games.find((g) => g.id === id)?.name ?? id;
  const placed = new Set(draft.tiers.flatMap((t) => t.games));
  const off = games.map((g) => g.id).filter((id) => !placed.has(id));
  const changed = JSON.stringify(draft) !== JSON.stringify(ladder);

  /** Move a game to tier `to` (an index), or off the ladder (-1). */
  const move = (id: string, to: number) => setDraft({
    tiers: draft.tiers.map((t, i) => ({ ...t, games: i === to ? [...t.games.filter((g) => g !== id), id] : t.games.filter((g) => g !== id) })),
  });
  const setWins = (i: number, wins: number) => setDraft({ tiers: draft.tiers.map((t, k) => (k === i ? { ...t, wins } : t)) });
  const addTier = () => setDraft({ tiers: [...draft.tiers, { games: [], wins: (draft.tiers.at(-1)?.wins ?? 0) + 10 }] });
  const dropTier = () => setDraft({ tiers: draft.tiers.slice(0, -1) });

  const save = async (next: Ladder) => {
    setBusy(true); setStatus(null);
    try {
      const r = await api<{ settings: PlatformSettings }>('/admin/settings', { method: 'PUT', token: session.token, body: { progression: next } });
      onSettings(r.settings);
      setStatus({ text: 'Saved' });
    } catch (e) {
      setStatus({ text: (e as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  };

  const mover = (id: string, at: number) => (
    <select className="mini-select" value={at} aria-label={`Move ${name(id)}`} onChange={(e) => move(id, Number(e.target.value))}>
      {draft.tiers.map((_, i) => <option key={i} value={i}>Tier {i + 1}</option>)}
      <option value={-1}>Off the ladder</option>
    </select>
  );

  return (
    <section className="settings-card" aria-labelledby="adm-ladder">
      <h2 id="adm-ladder">Progression ladder</h2>
      <p className="muted">For players you put on the ladder (in Accounts below): they can play and host only the games in their open tiers, and watch any room. Everyone starts with tier 1; wins in the open games (against people or computer players) open the next tier. Players not on the ladder can play everything.</p>
      <ol className="ladder-edit">
        {draft.tiers.map((t, i) => (
          <li key={i}>
            <div className="ladder-edit-head">
              <strong>Tier {i + 1}</strong>
              {i < draft.tiers.length - 1
                ? <label className="muted small">Wins to open tier {i + 2}: <input type="number" min={1} max={200} value={t.wins} onChange={(e) => setWins(i, Number(e.target.value))} /></label>
                : <span className="muted small">The top tier</span>}
            </div>
            <div className="ladder-edit-games">
              {t.games.length ? t.games.map((id) => <span key={id} className="ladder-game">{name(id)} {mover(id, i)}</span>) : <span className="muted small">No games yet: move some here.</span>}
            </div>
          </li>
        ))}
      </ol>
      {off.length > 0 && (
        <div className="ladder-edit-games"><span className="muted small">Not on the ladder (locked for players on it):</span>
          {off.map((id) => <span key={id} className="ladder-game">{name(id)} {mover(id, -1)}</span>)}
        </div>
      )}
      <div className="row admin-actions">
        <button className="btn small" disabled={draft.tiers.length >= MAX_TIERS} onClick={addTier}>Add a tier</button>
        <button className="btn small" disabled={draft.tiers.length <= 1} onClick={dropTier}>Remove the top tier</button>
        <button className="btn small" onClick={() => setDraft(structuredClone(DEFAULT_LADDER))}>Start from the suggested ladder</button>
        <button className="btn small primary" disabled={!changed || busy} onClick={() => save(draft)}>Save the ladder</button>
      </div>
      {status && <p className={status.error ? 'form-error' : 'admin-saved'} role="status">{status.text}</p>}
    </section>
  );
}
