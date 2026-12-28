import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from 'react';
import {
  clearLine, COLS, ROWS, ROSTER, STATS,
  type CarpetView, type Kind, type Side, type ViewUnit,
} from '../../shared/games/carpetcommand';
import type { GameClient, StageProps } from './types';
import { GameActions, PlayerStrip } from '../kit/kit';
import { BoardDefs, Cells, figureBox, FOG, Floor, geo, Obstacles, type Geo } from './carpetcommand-art/board';
import { diffFx, type Fx, type PendingShot } from './carpetcommand-fx';
import './carpetcommand.css';

// The board is drawn with the approved mock art (see carpetcommand-art/). Taps: each square takes a tap, and each
// figure has a tap circle of at least 22 px radius over it, so the target is at least 44 px across on a phone.

const TEAM_NAME = { green: 'Green', brown: 'Brown' } as const;
const dist = (ax: number, ay: number, bx: number, by: number) => Math.abs(ax - bx) + Math.abs(ay - by);
const homeRows = (side: Side) => (side === 'green' ? [7, 8, 9] : [0, 1, 2]);
const obstacleMap = (view: CarpetView) => new Map(view.terrain.map(t => [`${t.x},${t.y}`, t.kind]));

/** Measures the width the board may use, so tiles and tap circles are real screen pixels. */
function useBoardWidth(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(360);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setWidth(Math.max(240, Math.min(640, Math.floor(el.clientWidth || 360))));
    fit();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  return [ref, width];
}

function BoardFrame({ label, children }: { label: string; children: (g: Geo) => ReactElement }) {
  const [ref, width] = useBoardWidth();
  const g = geo(width);
  return (
    <div className="cc-board-wrap" ref={ref}>
      <svg className="cc-board" width={g.W} height={g.H} viewBox={`0 0 ${g.W} ${g.H}`} role="img" aria-label={label}>
        <BoardDefs />
        {children(g)}
      </svg>
    </div>
  );
}

/** A figure: its sprite, health pips when its health is known (one per point of its maximum), and a ring when
 *  selected or just revealed (dashed). A knocked-out figure (mark out) is drawn greyed. */
function FigureSvg({ g, kind, side, x, y, mark, selected, hp, max }: {
  g: Geo; kind: Kind; side: Side; x: number; y: number; mark?: string; selected?: boolean; hp?: number | null; max?: number;
}) {
  const b = figureBox(g, x, y, kind, side);
  const r = Math.max(1.8, g.tw * 0.07), gap = r * 1.6;
  const pipX = (i: number) => b.cx - ((max ?? 0) - 1) * gap / 2 + i * gap;
  return (
    <g className={`cc-fig ${side}${mark ? ` ${mark}` : ''}${selected ? ' selected' : ''}`}>
      {selected && <ellipse cx={b.cx} cy={b.cy} rx={g.tw * 0.55} ry={g.th * 0.55} fill="none" stroke="#f0a53c" strokeWidth={3} />}
      {mark === 'shown' && <ellipse cx={b.cx} cy={b.cy} rx={g.tw * 0.6} ry={g.th * 0.6} fill="none" stroke="#f0a53c" strokeWidth={2} strokeDasharray="5 3" />}
      <image href={b.src} x={b.x} y={b.y} width={b.w} height={b.h} />
      {hp !== null && hp !== undefined && max ? Array.from({ length: max }, (_, i) => (
        <circle key={i} className={`cc-pip${i < hp ? ' on' : ''}`} cx={pipX(i)} cy={b.y - r * 1.5} r={r} />
      )) : null}
    </g>
  );
}

/** Feedback for a shot, a hit, a knock-out or a muzzle flash (see carpetcommand-fx.ts). Fades on its own. */
function FxSvg({ g, f }: { g: Geo; f: Fx }) {
  const at = (x: number, y: number) => g.P(x + 0.5, y + 0.5);
  const p = at(f.x, f.y);
  const fs = Math.max(10, g.tw * 0.42);
  if (f.kind === 'shot' && f.fromX !== undefined && f.fromY !== undefined) {
    const a = at(f.fromX, f.fromY);
    return <line className="cc-fx shot" x1={a.x} y1={a.y} x2={p.x} y2={p.y} />;
  }
  if (f.kind === 'flash') return <circle className="cc-fx flash" cx={p.x} cy={p.y} r={g.tw * 0.4} />;
  if (f.kind === 'hit') return (
    <g>
      <ellipse className="cc-fx hit" cx={p.x} cy={p.y} rx={g.tw * 0.5} ry={g.th * 0.5} />
      <text className="cc-fx dmg" x={p.x} y={p.y - g.figH} fontSize={fs} textAnchor="middle">-{f.dmg}</text>
    </g>
  );
  return <text className="cc-fx out" x={p.x} y={p.y} fontSize={fs} textAnchor="middle">Out</text>;
}

/** Taps: a transparent diamond on every square, and a tap circle over each figure (at least 22 px radius). */
/** Tap targets: every square, then each figure's circle, then `priority` squares (valid moves or shots) on top,
 *  because a figure's circle reaches into its neighbours and must not steal a tap meant for a shaded square. */
function TapLayer({ g, onTap, figures, priority = [] }: { g: Geo; onTap(x: number, y: number): void; figures: { x: number; y: number; kind: Kind; side: Side }[]; priority?: { x: number; y: number }[] }) {
  const square = (x: number, y: number, key: string) => {
    const pts = [g.P(x, y), g.P(x + 1, y), g.P(x + 1, y + 1), g.P(x, y + 1)].map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    return <polygon key={key} points={pts} fill="transparent" className="cc-tap" data-x={x} data-y={y} onClick={() => onTap(x, y)} />;
  };
  const squares: ReactElement[] = [];
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) squares.push(square(x, y, `t${x},${y}`));
  return (
    <g>
      {squares}
      {figures.map(f => {
        const b = figureBox(g, f.x, f.y, f.kind, f.side);
        return (
          <circle key={`c${f.x},${f.y}`} cx={b.cx} cy={b.cy - g.figH * 0.4} r={Math.max(22, g.figH * 0.55)}
            fill="transparent" className="cc-tap" data-x={f.x} data-y={f.y} onClick={() => onTap(f.x, f.y)} />
        );
      })}
      {priority.map(p => square(p.x, p.y, `p${p.x},${p.y}`))}
    </g>
  );
}

// ------------------------------------------------------------------ setup

interface Spot { kind: Kind; x: number; y: number }

function Setup({ view, send }: { view: CarpetView; send: StageProps['send'] }) {
  const mySide = view.you as Side;
  const [kind, setKind] = useState<Kind | null>(null);
  const [spots, setSpots] = useState<Spot[]>([]);
  const obs = obstacleMap(view);
  const counts = ROSTER.reduce((m, k) => ({ ...m, [k]: (m[k] ?? 0) + 1 }), {} as Record<string, number>);
  const used = spots.reduce((m, s) => ({ ...m, [s.kind]: (m[s.kind] ?? 0) + 1 }), {} as Record<string, number>);
  const remaining: Kind[] = [];
  for (const k of ROSTER) if ((used[k] ?? 0) < (counts[k] ?? 0) && !remaining.includes(k)) remaining.push(k);
  const rows = homeRows(mySide);
  const ready = spots.length === ROSTER.length;

  // Taps: with a figure picked from the tray, a square takes it (a figure already there goes back to the tray);
  // with no figure picked, a placed figure is picked up again.
  const tap = (x: number, y: number) => {
    if (!rows.includes(y) || obs.has(`${x},${y}`)) return;
    const here = spots.find(s => s.x === x && s.y === y);
    if (kind) {
      setSpots([...spots.filter(s => s !== here), { kind, x, y }]);
      setKind(null);
      return;
    }
    if (here) {
      setSpots(spots.filter(s => s !== here));
      setKind(here.kind);
    }
  };

  return (
    <div className="cc-setup">
      <p className="cc-hint">Pick a figure from the tray, then tap a square in your back three rows. Your opponent cannot see them.</p>
      <div className="cc-tray" aria-label="Figures to place">
        {remaining.map(k => (
          <button key={k} className={`cc-chip${kind === k ? ' on' : ''}`} onClick={() => setKind(kind === k ? null : k)} aria-pressed={kind === k}>
            {k}{(counts[k] ?? 0) - (used[k] ?? 0) > 1 ? ` × ${(counts[k] ?? 0) - (used[k] ?? 0)}` : ''}
          </button>
        ))}
        {!remaining.length && <span className="cc-hint">All eight are placed.</span>}
      </div>
      <BoardFrame label="Setup board">
        {g => (
          <>
            <Floor g={g} />
            <Cells name="home" g={g} cells={rows.flatMap(y => Array.from({ length: COLS }, (_, x) => ({ c: x, r: y, fill: 'rgba(255, 230, 140, 0.18)' }))
              .filter(cell => !obs.has(`${cell.c},${cell.r}`)))} />
            <Obstacles g={g} />
            {spots.map(s => <FigureSvg key={`${s.x},${s.y}`} g={g} kind={s.kind} side={mySide} x={s.x} y={s.y} />)}
            <TapLayer g={g} onTap={tap} figures={spots.map(s => ({ ...s, side: mySide }))} />
          </>
        )}
      </BoardFrame>
      <div className="cc-actions">
        <button onClick={() => { setSpots([]); setKind(null); }}>Clear</button>
        <button onClick={() => send({ t: 'act', action: { type: 'placeForMe' } })}>Place for me</button>
        <button className="primary" disabled={!ready} onClick={() => send({ t: 'act', action: { type: 'place', units: spots.map(({ kind: k, x, y }) => ({ kind: k, x, y })) } })}>
          Ready
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ battle

/** What a shot would do, for the preview: range, line of sight, damage after cover, and the health left. */
function preview(view: CarpetView, obs: Map<string, string>, shooter: ViewUnit, target: ViewUnit) {
  const d = dist(shooter.x as number, shooter.y as number, target.x as number, target.y as number);
  const st = STATS[shooter.kind];
  const line = clearLine(shooter.x as number, shooter.y as number, target.x as number, target.y as number);
  let cover = obs.get(`${target.x},${target.y}`) === 'sock';
  if (!cover) {
    const dx = Math.sign((shooter.x as number) - (target.x as number)), dy = Math.sign((shooter.y as number) - (target.y as number));
    for (const [sx, sy] of [[dx, 0], [0, dy]]) {
      if (!sx && !sy) continue;
      const nx = (target.x as number) + sx, ny = (target.y as number) + sy;
      if (obs.get(`${nx},${ny}`) === 'block') cover = true;
      if (view.units.some(f => f.side === target.side && f.kind === 'Bulwark' && f.x === nx && f.y === ny)) cover = true;
    }
  }
  const dmg = Math.max(1, st.damage - (cover ? 1 : 0));
  return { d, line, cover, dmg, left: Math.max(0, (target.hp ?? 0) - dmg), inRange: d >= st.minRange && d <= st.range };
}

/** The squares your own figures can see now (fog on), from the public positions and the sight rules. */
function seenSquares(view: CarpetView, obs: Map<string, string>): Set<string> {
  const out = new Set<string>();
  if (!view.fog) return out;
  const mine = view.units.filter(u => u.mark === 'own' && u.hp !== null && u.hp > 0);
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    for (const u of mine) {
      const d = dist(u.x as number, u.y as number, c, r);
      if (d > STATS[u.kind].sight) continue;
      if (obs.get(`${c},${r}`) === 'sock' && d > 2) continue;
      if (!clearLine(u.x as number, u.y as number, c, r)) continue;
      out.add(`${c},${r}`);
      break;
    }
  }
  return out;
}

type Mode = 'move' | 'fire' | 'heal' | null;

function Play({ view, send }: { view: CarpetView; send: StageProps['send'] }) {
  const [sel, setSel] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>(null);
  const [aim, setAim] = useState<{ x: number; y: number } | null>(null);
  const mine = view.you as Side | null;
  const obs = obstacleMap(view);
  const seen = seenSquares(view, obs);
  const myTurn = view.turn !== null && view.turn === mine && view.phase === 'play' && !view.result;
  const selected = view.units.find(u => u.id === sel && u.mark === 'own' && u.hp !== null && u.hp > 0) ?? null;
  const opts = selected ? view.options[selected.id] : undefined;
  const moveSet = new Set((opts?.moves ?? []).map(m => `${m.x},${m.y}`));
  const shotSet = new Set((opts?.shots ?? []).map(m => `${m.x},${m.y}`));
  const healTargets = selected?.kind === 'Patcher' && myTurn
    ? view.units.filter(u => u.mark === 'own' && u.hp !== null && u.hp > 0 && u.id !== selected.id && (u.hp as number) < u.max
      && dist(u.x as number, u.y as number, selected.x as number, selected.y as number) === 1)
    : [];
  const healSet = new Set(healTargets.map(t => `${t.x},${t.y}`));
  const aimUnit = aim ? view.units.find(u => u.x === aim.x && u.y === aim.y && u.hp !== null && u.hp > 0 && u.side !== mine) ?? null : null;
  const pv = mode === 'fire' && aim && selected && selected.kind !== 'Lobber' && aimUnit ? preview(view, obs, selected, aimUnit) : null;
  const active = view.active;
  const canFire = !!selected && selected.kind !== 'Patcher';

  const [fx, setFx] = useState<Fx[]>([]);
  const prevView = useRef<CarpetView | null>(null);
  const pendingShot = useRef<PendingShot | null>(null);
  const pendingAt = useRef(0);
  // Each new view: work out what happened (hits, knock-outs, shots) and let it fade after a moment.
  // A fired shot only claims the next view for a few seconds, so a rejected shot cannot draw a stale line later.
  useEffect(() => {
    const live = Date.now() - pendingAt.current < 4000 ? pendingShot.current : null;
    const fresh = diffFx(prevView.current, view, live);
    prevView.current = view;
    pendingShot.current = null;
    if (!fresh.length) return;
    setFx(cur => [...cur, ...fresh]);
    const ids = new Set(fresh.map(f => f.id));
    setTimeout(() => setFx(cur => cur.filter(f => !ids.has(f.id))), 1400);
  }, [view]);

  const pick = (id: string | null) => { setSel(id); setMode(null); setAim(null); };
  const chooseMode = (m: Mode) => { setMode(mode === m ? null : m); setAim(null); };
  const done = () => { send({ t: 'act', action: { type: 'done' } }); setMode(null); setAim(null); };

  const onSquare = (x: number, y: number) => {
    const key = `${x},${y}`;
    // A square the current mode can target wins over picking a figure there: a Lobber's mortar can land on a friend,
    // and a Patcher heals a friend standing on a target square.
    if (myTurn && selected) {
      if (mode === 'move' && moveSet.has(key)) {
        send({ t: 'act', action: { type: 'move', unit: selected.id, to: { x, y } } });
        setMode(null);
        return;
      }
      if (mode === 'fire' && shotSet.has(key)) { setAim({ x, y }); return; }
      if (mode === 'heal' && healSet.has(key)) { setAim({ x, y }); return; }
    }
    const here = view.units.find(u => u.hp !== null && u.hp > 0 && u.x === x && u.y === y);
    if (here && here.mark === 'own') { pick(here.id); return; }
  };

  const confirm = () => {
    if (!selected || !aim || !mode) return;
    if (mode === 'heal') {
      const t = view.units.find(u => u.x === aim.x && u.y === aim.y && u.mark === 'own');
      if (t) send({ t: 'act', action: { type: 'heal', unit: selected.id, target: t.id } });
    } else {
      pendingShot.current = { from: { x: selected.x as number, y: selected.y as number }, to: aim };
      pendingAt.current = Date.now();
      send({ t: 'act', action: { type: 'fire', unit: selected.id, at: aim } });
    }
    setAim(null);
    setMode(null);
  };

  const drawn = view.units
    .filter(u => u.x !== null && u.y !== null)
    .sort((a, b) => ((a.x as number) + (a.y as number)) - ((b.x as number) + (b.y as number)));
  const outFoes = view.units.filter(u => u.mark === 'out' && u.side !== mine).map(u => u.kind);
  const aimTarget = aim ? `${aim.x + 1}, ${ROWS - aim.y}` : '';

  return (
    <div className="cc-play">
      <BoardFrame label="Battle board">
        {g => {
          const at = (k: string) => { const [c, r] = k.split(',').map(Number); return { c, r }; };
          const tints = [
            ...(mode === 'move' ? [...moveSet].map(k => ({ ...at(k), fill: '#7fb3e6', opacity: 0.7 })) : []),
            ...(mode === 'fire' ? [...shotSet].map(k => ({ ...at(k), stroke: '#f2a8a8' })) : []),
            ...(mode === 'heal' ? [...healSet].map(k => ({ ...at(k), stroke: '#f2a8a8' })) : []),
          ];
          const tintName = mode === 'move' ? 'move' : mode === 'heal' ? 'heal' : 'fire';
          const fog = mine && view.fog
            ? Array.from({ length: ROWS * COLS }, (_, n) => ({ c: n % COLS, r: Math.floor(n / COLS) })).filter(({ c, r }) => !seen.has(`${c},${r}`))
              .map(cell => ({ ...cell, fill: FOG, opacity: 0.68 }))
            : [];
          return (
            <>
              <Floor g={g} />
              <Cells g={g} cells={tints} name={tintName} />
              <Obstacles g={g} />
              <Cells g={g} cells={fog} name="fog" />
              {drawn.map(u => (
                <FigureSvg key={u.id} g={g} kind={u.kind} side={u.side} x={u.x as number} y={u.y as number}
                  mark={u.mark === 'last' ? 'last' : u.mark === 'shown' ? 'shown' : u.mark === 'out' ? 'out' : undefined}
                  selected={u.id === sel} hp={u.hp} max={u.max} />
              ))}
              {aim && <Cells g={g} cells={[{ c: aim.x, r: aim.y, stroke: '#ffd65a' }]} />}
              {fx.map(f => <FxSvg key={f.id} g={g} f={f} />)}
              <TapLayer g={g} onTap={onSquare} figures={drawn.filter(u => u.mark !== 'out').map(u => ({ x: u.x as number, y: u.y as number, kind: u.kind, side: u.side }))}
                priority={[...(mode === 'move' ? moveSet : mode === 'fire' ? shotSet : mode === 'heal' ? healSet : [])].map(k => { const [x, y] = k.split(',').map(Number); return { x, y }; })} />
            </>
          );
        }}
      </BoardFrame>
      {aim && mode && (
          <div className="cc-confirm">
            {pv && (
              <p className="cc-preview">Range {pv.d}{pv.inRange ? '' : ' (out of range)'} · sight {pv.line ? 'clear' : 'blocked by a book'} · hits for {pv.dmg}{pv.cover ? ' (cover)' : ''}, leaves {pv.left}</p>
            )}
            {mode === 'fire' && selected?.kind === 'Lobber' && (
              <p className="cc-preview">Mortar lands at {aimTarget}: 2 on that square, 1 on each neighbour, friends too.</p>
            )}
            {mode === 'fire' && selected?.kind !== 'Lobber' && !aimUnit && (
              <p className="cc-preview">No enemy there.</p>
            )}
            {mode === 'heal' && <p className="cc-preview">Heals the friend at {aimTarget} by 2 health.</p>}
            <div className="cc-actions">
              <button className="primary" onClick={confirm}>{mode === 'heal' ? 'Heal' : selected?.kind === 'Lobber' ? 'Lob here' : 'Fire'}</button>
              <button onClick={() => setAim(null)}>Cancel</button>
            </div>
          </div>
        )}
      <p className="cc-legend">Green: round base. Brown: square base. Dashed ring: just revealed. Pips: health left.</p>
    <div className="cc-status">
      {view.result
        ? <p className="cc-hint">Game over: {view.result.reason}.</p>
        : view.phase === 'setup' || !view.turn
          ? <p className="cc-hint">Waiting for the other side to place.</p>
          : <p className="cc-hint">{myTurn
            ? (active ? 'Finish the figure you are moving (Done).' : `Pick a figure (${view.limit - view.acted.length} left).`)
            : `${TEAM_NAME[view.turn]} to move.`}</p>}
      {selected ? (
        <div className="cc-card">
          <strong>{selected.kind}</strong>
          <span>Health {selected.hp}/{selected.max} · Move {STATS[selected.kind].move} · Range {STATS[selected.kind].minRange > 1 ? `${STATS[selected.kind].minRange}–` : ''}{STATS[selected.kind].range} · Sight {STATS[selected.kind].sight}</span>
        </div>
      ) : <p className="cc-hint">Tap one of your figures to see its stats.</p>}
      {selected && (
        <div className="cc-actions">
          <button disabled={!myTurn || moveSet.size === 0} className={mode === 'move' ? 'primary' : undefined} onClick={() => chooseMode('move')}>Move</button>
          {canFire && selected.kind !== 'Patcher' && (
            <button disabled={!myTurn || shotSet.size === 0} className={mode === 'fire' ? 'primary' : undefined} onClick={() => chooseMode('fire')}>Fire</button>
          )}
          {selected.kind === 'Patcher' && (
            <button disabled={!myTurn || healTargets.length === 0} className={mode === 'heal' ? 'primary' : undefined} onClick={() => chooseMode('heal')}>Heal</button>
          )}
          <button disabled={!myTurn || !active} onClick={done}>Done</button>
        </div>
      )}
        {outFoes.length > 0 && <p className="cc-hint">Enemy out: {outFoes.join(', ')}</p>}
        <div className="cc-actions">
          <button disabled={!myTurn || !!active} onClick={() => { send({ t: 'act', action: { type: 'endTurn' } }); setSel(null); setMode(null); setAim(null); }}>End turn</button>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ stage

function CarpetStage(props: StageProps) {
  const { snap, send, receivedAt } = props;
  const view = snap.game.view as CarpetView | null;
  if (!view) return (
    <div className="board-stage">
      <p className="empty">Waiting for the board.</p>
      <GameActions snap={snap} send={send} />
    </div>
  );
  const mine = view.you as Side | null;
  const top: Side = mine === 'brown' ? 'green' : 'brown';
  const settingUp = view.phase === 'setup' && !!mine && !view.placed[mine];
  return (
    <div className="board-stage cc-stage">
      <PlayerStrip snap={snap} send={send} seatId={top} toMove={view.turn === top} receivedAt={receivedAt} />
      {settingUp ? <Setup view={view} send={send} />
        : view.phase === 'setup'
          ? <div className="cc-setup">
            <p className="cc-hint">{mine ? 'Your figures are placed. Waiting for the other side.' : 'Both sides are placing.'}</p>
            <BoardFrame label="Board">
              {g => (
                <>
                  <Floor g={g} />
                  <Obstacles g={g} />
                  {view.units.filter(u => u.x !== null).map(u => <FigureSvg key={u.id} g={g} kind={u.kind} side={u.side} x={u.x as number} y={u.y as number} />)}
                </>
              )}
            </BoardFrame>
          </div>
          : <Play view={view} send={send} />}
      <PlayerStrip snap={snap} send={send} seatId={mine === 'brown' ? 'brown' : 'green'} toMove={view.turn === (mine ?? 'green')} receivedAt={receivedAt} />
      <GameActions snap={snap} send={send} />
    </div>
  );
}

function LogTab({ snap }: StageProps) {
  const view = snap.game.view as CarpetView | null;
  if (!view?.log.length) return <p className="empty">Nothing has happened yet.</p>;
  return (
    <ol className="cc-log">
      {view.log.map((line, i) => <li key={i}>{line}</li>)}
    </ol>
  );
}

function ConfigPickerView({ value, onChange, disabled }: { value: unknown; onChange(v: unknown): void; disabled?: boolean }) {
  const fog = (value as { fog?: boolean } | null)?.fog !== false;
  return (
    <div className="cc-config">
      <span>Fog of war</span>
      <div className="cc-toggle" role="group" aria-label="Fog of war">
        <button type="button" aria-pressed={fog} disabled={disabled} onClick={() => onChange({ fog: true })}>On</button>
        <button type="button" aria-pressed={!fog} disabled={disabled} onClick={() => onChange({ fog: false })}>Off</button>
      </div>
      <p className="hint">Off: both sides see the whole floor. Placement stays hidden either way.</p>
    </div>
  );
}

export const carpetCommandClient: GameClient = {
  id: 'carpetcommand',
  Stage: CarpetStage,
  tab: { label: 'Log', Component: LogTab },
  seatExtra: (_props, seatId) => <span className={`cc-seat ${seatId}`} aria-hidden="true" />,
  ConfigPicker: ConfigPickerView,
};
