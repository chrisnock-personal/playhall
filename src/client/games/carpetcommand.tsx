import { useState } from 'react';
import {
  clearLine, COLS, ROWS, ROSTER, STATS,
  type CarpetView, type Kind, type Side, type ViewUnit,
} from '../../shared/games/carpetcommand';
import type { GameClient, StageProps } from './types';
import { GameActions, PlayerStrip } from '../kit/kit';
import './carpetcommand.css';

// The isometric floor. Placeholder figures for now (final art comes later): a round grass base for Green and a
// square base for Brown, so the team reads by shape as well as colour.
const TW = 44, TH = 22, PAD = 26, LIFT = 26;
const OX = (ROWS - 1) * TW / 2 + PAD;
const OY = PAD + LIFT;
const VW = (COLS - 1 + ROWS - 1) * TW / 2 + PAD * 2;
const VH = (COLS - 1 + ROWS - 1) * TH / 2 + PAD * 2 + LIFT + 14;
const P = (c: number, r: number) => ({ x: (c - r) * TW / 2 + OX, y: (c + r) * TH / 2 + OY });
const pts = (cells: [number, number][]) => cells.map(([c, r]) => P(c, r)).map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

const LETTER: Record<Kind, string> = { Trooper: 'T', Dasher: 'D', Longshot: 'L', Lobber: 'O', Bulwark: 'W', Patcher: 'P' };
const TEAM = { green: { fill: '#5f8f3a', rim: '#2f4a1c' }, brown: { fill: '#8a5a2b', rim: '#4a2e12' } };
const dist = (ax: number, ay: number, bx: number, by: number) => Math.abs(ax - bx) + Math.abs(ay - by);
const isHome = (side: Side, y: number) => (side === 'green' ? y >= 7 : y <= 2);

/** The squares your own figures can see now (fog on). Drawn from public positions and the sight rules. */
function seenSquares(view: CarpetView, obs: Map<string, string>): Set<string> {
  const out = new Set<string>();
  const mine = view.units.filter(u => u.mark === 'own' && u.hp !== null && u.hp > 0);
  if (!view.fog) return out;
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

function Setup({ view, send }: { view: CarpetView; send: StageProps['send'] }) {
  const mySide = view.you as Side;
  const [kind, setKind] = useState<Kind | null>(null);
  const [spots, setSpots] = useState<{ kind: Kind; x: number; y: number }[]>([]);
  const remaining: Kind[] = [];
  const counts = ROSTER.reduce((m, k) => ({ ...m, [k]: (m[k] ?? 0) + 1 }), {} as Record<string, number>);
  const used = spots.reduce((m, s) => ({ ...m, [s.kind]: (m[s.kind] ?? 0) + 1 }), {} as Record<string, number>);
  for (const k of ROSTER) if ((used[k] ?? 0) < (counts[k] ?? 0) && !remaining.includes(k)) remaining.push(k);
  const obs = new Map(view.terrain.map(t => [`${t.x},${t.y}`, t.kind]));
  const tap = (x: number, y: number) => {
    if (!isHome(mySide, y) || obs.has(`${x},${y}`)) return;
    const here = spots.find(s => s.x === x && s.y === y);
    const next = spots.filter(s => !(s.x === x && s.y === y));
    if (here) {
      // Dropping a figure on a filled square swaps it back to the tray.
      setSpots(next);
      setKind(here.kind);
      return;
    }
    if (!kind) return;
    setSpots([...next.filter(s => s.kind !== kind), { kind, x, y }]);
    setKind(null);
  };
  const ready = spots.length === ROSTER.length;
  const rows = mySide === 'green' ? [7, 8, 9] : [0, 1, 2];
  return (
    <div className="cc-setup">
      <p className="cc-hint">Place your eight figures in your back three rows. Your opponent cannot see them.</p>
      <div className="cc-tray" aria-label="Figures to place">
        {remaining.map(k => (
          <button key={k} className={`cc-chip${kind === k ? ' on' : ''}`} onClick={() => setKind(kind === k ? null : k)}
            aria-pressed={kind === k}>{k} {(counts[k] ?? 0) - (used[k] ?? 0) > 1 ? `× ${(counts[k] ?? 0) - (used[k] ?? 0)}` : ''}</button>
        ))}
        {!remaining.length && <span className="cc-hint">All eight are placed.</span>}
      </div>
      <div className="cc-board-wrap">
        <svg className="cc-board" viewBox={`0 0 ${VW} ${VH}`} role="img" aria-label="Setup board">
          {Array.from({ length: ROWS * COLS }, (_, n) => {
            const x = n % COLS, y = Math.floor(n / COLS);
            const home = rows.includes(y) && !obs.has(`${x},${y}`);
            const cell = spots.find(s => s.x === x && s.y === y);
            return (
              <g key={n} onClick={() => tap(x, y)} className={home ? 'cc-tile home' : 'cc-tile'} data-x={x} data-y={y}>
                <polygon points={pts([[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]])} />
                {cell && <FigureSvg kind={cell.kind} side={mySide} x={x} y={y} />}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="cc-actions">
        <button onClick={() => send({ t: 'act', action: { type: 'placeForMe' } })}>Place for me</button>
        <button className="primary" disabled={!ready} onClick={() => send({ t: 'act', action: { type: 'place', units: spots } })}>
          Ready
        </button>
      </div>
    </div>
  );
}

function FigureSvg({ kind, side, x, y, mark, hp, max, selected, out }: {
  kind: Kind; side: Side; x: number; y: number; mark?: string; hp?: number | null; max?: number; selected?: boolean; out?: boolean;
}) {
  const c = P(x + 0.5, y + 0.5);
  const team = TEAM[side];
  return (
    <g className={`cc-fig ${side}${mark ? ` ${mark}` : ''}${selected ? ' selected' : ''}${out ? ' out' : ''}`}>
      {side === 'green'
        ? <ellipse cx={c.x} cy={c.y + 4} rx={11} ry={5} fill={team.fill} stroke={team.rim} />
        : <rect x={c.x - 9} y={c.y - 1} width={18} height={10} fill={team.fill} stroke={team.rim} />}
      <text x={c.x} y={c.y - 6} textAnchor="middle" className="cc-letter">{LETTER[kind]}</text>
      {hp !== null && hp !== undefined && max ? <text x={c.x} y={c.y + 16} textAnchor="middle" className="cc-hp">{hp}/{max}</text> : null}
    </g>
  );
}

function Play({ view, send, receivedAt }: { view: CarpetView; send: StageProps['send']; receivedAt: number }) {
  const [sel, setSel] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const mine = view.you as Side | null;
  const obs = new Map(view.terrain.map(t => [`${t.x},${t.y}`, t.kind]));
  const seen = seenSquares(view, obs);
  const myTurn = view.turn !== null && view.turn === mine && view.phase === 'play';
  const selected = view.units.find(u => u.id === sel && u.mark === 'own' && u.hp !== null && u.hp > 0) ?? null;
  const opts = selected ? view.options[selected.id] : undefined;
  const moveSet = new Set((opts?.moves ?? []).map(m => `${m.x},${m.y}`));
  const shotSet = new Set((opts?.shots ?? []).map(m => `${m.x},${m.y}`));
  const target = hover && selected ? view.units.find(u => `${u.x},${u.y}` === hover && u.side !== mine && u.hp !== null && u.hp > 0) : null;
  const pv = target && selected && shotSet.has(`${target.x},${target.y}`) && selected.kind !== 'Lobber' ? preview(view, obs, selected, target) : null;
  const active = view.active;
  const healTargets = selected?.kind === 'Patcher' && myTurn
    ? view.units.filter(u => u.mark === 'own' && u.hp !== null && u.hp > 0 && u.id !== selected.id && (u.hp as number) < u.max && Math.abs((u.x as number) - (selected.x as number)) + Math.abs((u.y as number) - (selected.y as number)) === 1)
    : [];
  void receivedAt;

  const onSquare = (x: number, y: number) => {
    if (!myTurn) return;
    const key = `${x},${y}`;
    const here = view.units.find(u => u.hp !== null && u.hp > 0 && u.x === x && u.y === y);
    if (here && here.mark === 'own') { setSel(here.id); return; }
    if (!selected) return;
    if (healTargets.some(t => t.x === x && t.y === y)) { send({ t: 'act', action: { type: 'heal', unit: selected.id, target: here!.id } }); return; }
    // A Lobber square that is also a reachable empty square moves (the lob stays on the squares it cannot walk to).
    const lobHere = selected.kind === 'Lobber' && shotSet.has(key) && !moveSet.has(key);
    if (shotSet.has(key) && (lobHere || (selected.kind !== 'Lobber' && here && here.side !== mine))) {
      send({ t: 'act', action: { type: 'fire', unit: selected.id, at: { x, y } } });
      return;
    }
    if (moveSet.has(key)) send({ t: 'act', action: { type: 'move', unit: selected.id, to: { x, y } } });
  };

  const drawn = view.units
    .filter(u => u.x !== null && u.y !== null)
    .sort((a, b) => ((a.x as number) + (a.y as number)) - ((b.x as number) + (b.y as number)));
  const outFoes = view.units.filter(u => u.mark === 'out' && u.side !== mine).map(u => u.kind);
  return (
    <div className="cc-play">
      <div className="cc-board-wrap">
        <svg className="cc-board" viewBox={`0 0 ${VW} ${VH}`} role="img" aria-label="Battle board">
          {Array.from({ length: ROWS * COLS }, (_, n) => {
            const x = n % COLS, y = Math.floor(n / COLS);
            const key = `${x},${y}`;
            const cls = ['cc-tile'];
            if (moveSet.has(key)) cls.push('move');
            if (shotSet.has(key)) cls.push('shot');
            if (view.fog && mine && !seen.has(key)) cls.push('fog');
            return (
              <g key={n} className={cls.join(' ')} data-x={x} data-y={y} onClick={() => onSquare(x, y)} onMouseEnter={() => setHover(key)} onMouseLeave={() => setHover(null)}>
                <polygon points={pts([[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]])} />
              </g>
            );
          })}
          {view.terrain.map(t => <ObstacleSvg key={`o${t.x},${t.y}`} kind={t.kind} x={t.x} y={t.y} />)}
          {drawn.map(u => (
            <FigureSvg key={u.id} kind={u.kind} side={u.side} x={u.x as number} y={u.y as number}
              mark={u.mark === 'last' ? 'last' : u.mark === 'shown' ? 'shown' : undefined}
              hp={u.hp} max={u.max} selected={u.id === sel} />
          ))}
        </svg>
      </div>
      <div className="cc-status">
        {view.result
          ? <p className="cc-hint">Game over: {view.result.reason}.</p>
          : view.phase === 'setup' || !view.turn
            ? <p className="cc-hint">Waiting for the other side to place.</p>
            : <p className="cc-hint">{myTurn ? `Your turn: ${active ? 'finish the figure you are moving (Done).' : `pick a figure (${view.limit - view.acted.length} left).`}` : `${view.turn} to move.`}</p>}
        {selected && <p className="cc-sel">{selected.kind} · health {selected.hp}/{selected.max}</p>}
        {pv && (
          <p className="cc-preview">Range {pv.d}{pv.inRange ? '' : ' (out of range)'} · sight {pv.line ? 'clear' : 'blocked by a book'} · hits for {pv.dmg}{pv.cover ? ' (cover)' : ''}, leaves {pv.left}</p>
        )}
        {outFoes.length > 0 && <p className="cc-hint">Enemy out: {outFoes.join(', ')}</p>}
        <div className="cc-actions">
          <button disabled={!myTurn || !active} onClick={() => send({ t: 'act', action: { type: 'done' } })}>Done</button>
          <button disabled={!myTurn || !!active} onClick={() => send({ t: 'act', action: { type: 'endTurn' } })}>End turn</button>
        </div>
      </div>
    </div>
  );
}

function ObstacleSvg({ kind, x, y }: { kind: string; x: number; y: number }) {
  const c = P(x + 0.5, y + 0.5);
  if (kind === 'book') return <rect className="cc-book" x={c.x - 10} y={c.y - 22} width={20} height={22} rx={2} />;
  if (kind === 'block') return <rect className="cc-block" x={c.x - 9} y={c.y - 14} width={18} height={14} rx={3} />;
  return <ellipse className="cc-sock" cx={c.x} cy={c.y + 2} rx={10} ry={4} />;
}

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
          ? <div className="cc-setup"><p className="cc-hint">{mine ? 'Your figures are placed. Waiting for the other side.' : 'Both sides are placing.'}</p>
            <div className="cc-board-wrap"><svg className="cc-board" viewBox={`0 0 ${VW} ${VH}`} aria-label="Board">
              {view.terrain.map(t => <ObstacleSvg key={`o${t.x},${t.y}`} kind={t.kind} x={t.x} y={t.y} />)}
              {view.units.filter(u => u.x !== null).map(u => <FigureSvg key={u.id} kind={u.kind} side={u.side} x={u.x as number} y={u.y as number} hp={u.hp} max={u.max} />)}
            </svg></div></div>
          : <Play view={view} send={send} receivedAt={receivedAt} />}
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
