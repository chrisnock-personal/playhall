// Carpet Command (working name): toy soldiers, Green against Brown, fighting across a child's bedroom floor.
// Two players, each with their own fog of war; watchers see everything. The rules follow the signed-off design
// (design folder: toy-soldiers/RULES.md). The server checks every move and gives each seat only its own view:
// hidden enemy positions, health and sight never leave this module.

import type { GameModule, GameResult, GameContext } from '../game';

export type Side = 'green' | 'brown';
export const SIDES: Side[] = ['green', 'brown'];
export const COLS = 12;
export const ROWS = 10;
/** Each side takes this many turns; then the health lead decides. */
export const TURNS_EACH = 15;

export type Kind = 'Trooper' | 'Dasher' | 'Longshot' | 'Lobber' | 'Bulwark' | 'Patcher';
/** One side's army: 8 figures. */
export const ROSTER: Kind[] = ['Trooper', 'Trooper', 'Trooper', 'Dasher', 'Longshot', 'Lobber', 'Bulwark', 'Patcher'];

export interface Stats { move: number; minRange: number; range: number; hp: number; damage: number; sight: number }
export const STATS: Record<Kind, Stats> = {
  Trooper: { move: 3, minRange: 1, range: 4, hp: 4, damage: 2, sight: 4 },
  Dasher: { move: 5, minRange: 1, range: 3, hp: 3, damage: 2, sight: 6 },
  Longshot: { move: 2, minRange: 1, range: 7, hp: 3, damage: 3, sight: 4 },
  Lobber: { move: 2, minRange: 2, range: 5, hp: 4, damage: 2, sight: 3 },
  Bulwark: { move: 2, minRange: 1, range: 2, hp: 7, damage: 2, sight: 3 },
  Patcher: { move: 3, minRange: 1, range: 1, hp: 3, damage: 0, sight: 3 },
};
export const PATCH = 2;

export type Terrain = 'book' | 'block' | 'sock';
// The floor: books, building blocks and socks, mirrored so both sides are equal (x -> 11-x, y -> 9-y).
const OBS_BASE: [number, number, Terrain][] = [[3, 4, 'book'], [1, 6, 'block'], [5, 3, 'block'], [7, 4, 'sock']];
const OBS = new Map<number, Terrain>();
const idx = (x: number, y: number) => y * COLS + x;
for (const [x, y, t] of OBS_BASE) {
  OBS.set(idx(x, y), t);
  OBS.set(idx(COLS - 1 - x, ROWS - 1 - y), t);
}
export const TERRAIN: { x: number; y: number; kind: Terrain }[] =
  [...OBS.entries()].map(([i, kind]) => ({ x: i % COLS, y: Math.floor(i / COLS), kind }));

const DIRS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const inBoard = (x: number, y: number) => x >= 0 && y >= 0 && x < COLS && y < ROWS;
const other = (s: Side): Side => (s === 'green' ? 'brown' : 'green');
const dist = (ax: number, ay: number, bx: number, by: number) => Math.abs(ax - bx) + Math.abs(ay - by);
const homeRows = (s: Side) => (s === 'green' ? [7, 8, 9] : [0, 1, 2]);
const label = (s: Side) => (s === 'green' ? 'Green' : 'Brown');

export interface Unit { id: string; side: Side; kind: Kind; x: number; y: number; hp: number }
export interface Activation { unit: string; moved: boolean; fired: boolean; left: number }
export interface LogLine { by: Side; text: string; foe: string | null; watch: string }

export interface CarpetState {
  fog: boolean;
  phase: 'setup' | 'play' | 'over';
  first: Side;
  placed: Record<Side, boolean>;
  units: Unit[];
  /** Turns finished so far; the turn in progress has this index. Index 0 is the first turn (2 activations). */
  turnIndex: number;
  /** Units that have activated this turn. */
  acted: string[];
  active: Activation | null;
  /** Enemy unit ids each side can see now (team vision). */
  vis: Record<Side, string[]>;
  /** Enemy unit ids shown to each side (muzzle flash, or walked into) until the end of the turn index. */
  shown: Record<Side, Record<string, number>>;
  /** Last-seen markers of enemy units: faded until the end of the turn index. */
  marks: Record<Side, Record<string, { x: number; y: number; until: number }>>;
  log: LogLine[];
  result: GameResult | null;
}

export interface CarpetConfig { fog: boolean }

export type CarpetAction =
  | { type: 'place'; units: { kind: Kind; x: number; y: number }[] }
  | { type: 'placeForMe' }
  | { type: 'move'; unit: string; to: { x: number; y: number } }
  | { type: 'fire'; unit: string; at: { x: number; y: number } }
  | { type: 'heal'; unit: string; target: string }
  | { type: 'done' }
  | { type: 'endTurn' }
  | { type: 'resign' };

export interface ViewUnit {
  id: string;
  side: Side;
  kind: Kind;
  /** null when the position is hidden (an enemy known only as out, or a faded marker has no health). */
  x: number | null;
  y: number | null;
  hp: number | null;
  max: number;
  /** own: your figure. seen: in your team's sight now. shown: a flash or a reveal. last: faded last-seen marker.
   *  out: knocked out (announced to both). all: a watcher sees everything. */
  mark: 'own' | 'seen' | 'shown' | 'last' | 'out' | 'all';
}

export interface CarpetView {
  fog: boolean;
  phase: 'setup' | 'play' | 'over';
  you: Side | null;
  placed: Record<Side, boolean>;
  first: Side | null;
  turn: Side | null;
  turnIndex: number;
  turnsEach: number;
  /** Activations this turn for the side to move. */
  limit: number;
  acted: string[];
  active: Activation | null;
  units: ViewUnit[];
  /** Your figures' legal moves and shots right now (empty for watchers and when it is not your turn). */
  options: Record<string, { moves: { x: number; y: number; cost: number }[]; shots: { x: number; y: number; lob: boolean }[] }>;
  terrain: { x: number; y: number; kind: Terrain }[];
  log: string[];
  result: GameResult | null;
}

// ---------------------------------------------------------------- rules helpers

const sideOfTurn = (s: CarpetState, i: number): Side => (i % 2 === 0 ? s.first : other(s.first));
const nextTurnOf = (s: CarpetState, side: Side, k: number) => (sideOfTurn(s, k) === side ? k + 2 : k + 1);
const unitAt = (s: CarpetState, x: number, y: number) => s.units.find(u => u.hp > 0 && u.x === x && u.y === y);
const aliveOf = (s: CarpetState, side: Side) => s.units.filter(u => u.side === side && u.hp > 0);
const byId = (s: CarpetState, id: string) => s.units.find(u => u.id === id);
export const turnLimit = (s: CarpetState) =>
  Math.min(s.turnIndex === 0 ? 2 : 3, aliveOf(s, sideOfTurn(s, s.turnIndex)).length);

/** A straight line between square centres is blocked only by a book. Touching a corner or an edge does not block. */
export function clearLine(ax: number, ay: number, bx: number, by: number): boolean {
  const n = 200;
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const px = ax + 0.5 + (bx - ax) * t;
    const py = ay + 0.5 + (by - ay) * t;
    if (Math.abs(px - Math.round(px)) < 1e-9 || Math.abs(py - Math.round(py)) < 1e-9) continue;
    if (OBS.get(idx(Math.floor(px), Math.floor(py))) === 'book') return false;
  }
  return true;
}

function sightOf(s: CarpetState, u: Unit, e: Unit): boolean {
  if (!s.fog) return true;
  const d = dist(u.x, u.y, e.x, e.y);
  if (OBS.get(idx(e.x, e.y)) === 'sock' && d > 2) return false;
  if (d > STATS[u.kind].sight) return false;
  return clearLine(u.x, u.y, e.x, e.y);
}

function visibleFoes(s: CarpetState, side: Side): string[] {
  const foes = s.units.filter(u => u.side !== side && u.hp > 0);
  if (!s.fog) return foes.map(u => u.id);
  const mine = aliveOf(s, side);
  return foes.filter(e => mine.some(u => sightOf(s, u, e))).map(e => e.id);
}

/** Updates team vision and last-seen markers. Runs after every action. */
export function refreshVision(s: CarpetState): void {
  if (s.phase !== 'play') return;
  const k = s.turnIndex;
  for (const side of SIDES) {
    const now = visibleFoes(s, side);
    const prev = s.vis[side];
    for (const e of s.units) {
      if (e.side === side || e.hp <= 0) continue;
      if (now.includes(e.id)) delete s.marks[side][e.id];
      else if (prev.includes(e.id) && !s.marks[side][e.id]) {
        s.marks[side][e.id] = { x: e.x, y: e.y, until: nextTurnOf(s, side, k) };
      }
    }
    s.vis[side] = now;
  }
}

/**
 * Squares a unit can reach with `budget` points. Friends and seen enemies block. Unseen enemies are treated as
 * absent, so the offered squares never reveal them; route() stops the walk before one and reveals it.
 */
function reach(s: CarpetState, side: Side, u: Unit, budget: number) {
  const seen = new Set(s.vis[side]);
  const block = new Set<number>();
  const hidden = new Map<number, Unit>();
  for (const v of s.units) {
    if (v.hp <= 0 || v.id === u.id) continue;
    const i = idx(v.x, v.y);
    if (v.side === side || seen.has(v.id)) block.add(i);
    else hidden.set(i, v);
  }
  const start = idx(u.x, u.y);
  const cost = new Map<number, number>([[start, 0]]);
  const prev = new Map<number, number>();
  const done = new Set<number>();
  for (;;) {
    let here = -1, best = Infinity;
    for (const [i, c] of cost) if (!done.has(i) && c < best) { best = c; here = i; }
    if (here < 0) break;
    done.add(here);
    const x = here % COLS, y = Math.floor(here / COLS);
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (!inBoard(nx, ny)) continue;
      const n = idx(nx, ny);
      const t = OBS.get(n);
      if (t === 'book' || t === 'block' || block.has(n)) continue;
      const c = best + (t === 'sock' ? 2 : 1);
      if (c > budget) continue;
      if (!cost.has(n) || c < (cost.get(n) as number)) { cost.set(n, c); prev.set(n, here); }
    }
  }
  return { cost, prev, hidden, start };
}

/** Walks a move: returns where the unit stops, what it cost, and an unseen enemy it bumped into (if any). */
function route(s: CarpetState, side: Side, u: Unit, to: { x: number; y: number }, budget: number)
  : { error: string } | { x: number; y: number; cost: number; bumped?: Unit } {
  if (!inBoard(to.x, to.y)) return { error: 'That square is off the carpet' };
  const { cost, prev, hidden, start } = reach(s, side, u, budget);
  const target = idx(to.x, to.y);
  if (!cost.has(target)) return { error: 'That square is too far, or blocked' };
  const path = [target];
  while (path[0] !== start) path.unshift(prev.get(path[0]) as number);
  let stop = start;
  for (let j = 1; j < path.length; j++) {
    const i = path[j];
    const bumped = hidden.get(i);
    if (bumped) return { x: stop % COLS, y: Math.floor(stop / COLS), cost: cost.get(stop) as number, bumped };
    stop = i;
  }
  return { x: to.x, y: to.y, cost: cost.get(target) as number };
}

function inCover(s: CarpetState, shooter: Unit, target: Unit): boolean {
  if (OBS.get(idx(target.x, target.y)) === 'sock') return true;
  const dx = Math.sign(shooter.x - target.x), dy = Math.sign(shooter.y - target.y);
  for (const [sx, sy] of [[dx, 0], [0, dy]]) {
    if (!sx && !sy) continue;
    const nx = target.x + sx, ny = target.y + sy;
    if (!inBoard(nx, ny)) continue;
    if (OBS.get(idx(nx, ny)) === 'block') return true;
    const f = unitAt(s, nx, ny);
    if (f && f.side === target.side && f.kind === 'Bulwark') return true; // a friend directly behind a Bulwark
  }
  return false;
}

function knockOut(s: CarpetState, by: Side, victim: Unit): void {
  const name = `${label(victim.side)} ${victim.kind}`;
  const line = `${name} is out.`;
  s.log.push({ by, text: line, foe: line, watch: line });
}

function shoot(s: CarpetState, seat: Side, u: Unit, e: Unit): void {
  const cover = inCover(s, u, e);
  const dmg = Math.max(1, STATS[u.kind].damage - (cover ? 1 : 0));
  e.hp = Math.max(0, e.hp - dmg);
  const who = `${label(seat)} ${u.kind}`, whom = `${label(e.side)} ${e.kind}`;
  s.log.push({
    by: seat,
    text: `${who} hit ${whom} for ${dmg}${cover ? ' (in cover)' : ''}; ${e.hp} health left.`,
    foe: `${who} fired at your ${e.kind}.`,
    watch: `${who} hit ${whom} for ${dmg}${cover ? ' (in cover)' : ''}; ${e.hp} health left.`,
  });
  if (e.hp === 0) knockOut(s, seat, e);
  s.shown[other(seat)][u.id] = nextTurnOf(s, other(seat), s.turnIndex); // muzzle flash
}

/** A mortar: 2 on the square it lands on, 1 on each of the 8 neighbours (friends too). Ignores sight and cover. */
function lob(s: CarpetState, seat: Side, u: Unit, at: { x: number; y: number }): void {
  const seen = new Set(s.vis[seat]);
  const hits: { v: Unit; dmg: number }[] = [];
  for (const v of s.units) {
    if (v.hp <= 0) continue;
    const d = Math.max(Math.abs(v.x - at.x), Math.abs(v.y - at.y));
    if (d <= 1) hits.push({ v, dmg: d === 0 ? 2 : 1 });
  }
  const mine: string[] = [], watch: string[] = [], dead: Unit[] = [];
  for (const { v, dmg } of hits) {
    v.hp = Math.max(0, v.hp - dmg);
    const line = `${label(v.side)} ${v.kind} took ${dmg} (${v.hp} left)`;
    watch.push(line);
    if (v.side === seat || seen.has(v.id)) mine.push(line);
    if (v.hp === 0) dead.push(v);
  }
  const who = `${label(seat)} ${u.kind}`;
  s.log.push({
    by: seat,
    text: mine.length ? `${who} mortar: ${mine.join('; ')}.` : `${who} mortar landed out of sight: no result.`,
    foe: `A mortar landed at ${at.x + 1}, ${ROWS - at.y}.` + (hits.some(h => h.v.side !== seat) ? ' Your figures in the splash: ' + hits.filter(h => h.v.side !== seat).map(h => `${h.v.kind} took ${h.dmg}`).join('; ') + '.' : ''),
    watch: `${who} mortar at ${at.x + 1}, ${ROWS - at.y}: ${watch.join('; ') || 'no hits'}.`,
  });
  for (const v of dead) knockOut(s, seat, v);
  s.shown[other(seat)][u.id] = nextTurnOf(s, other(seat), s.turnIndex);
}

function activate(s: CarpetState, seat: Side, unitId: string): string | null {
  const u = byId(s, unitId);
  if (!u || u.side !== seat || u.hp <= 0) return 'That figure is not yours, or is out';
  if (s.active) return s.active.unit === unitId ? null : 'Finish the figure you are moving first (Done)';
  if (s.acted.includes(unitId)) return 'That figure has already acted this turn';
  if (s.acted.length >= turnLimit(s)) return 'No more activations this turn';
  s.acted.push(unitId);
  s.active = { unit: unitId, moved: false, fired: false, left: STATS[u.kind].move };
  return null;
}

/** Ends the turn: expires markers and shown figures that ran out, then passes play on (or ends the game). */
function advance(s: CarpetState): void {
  const k = s.turnIndex;
  for (const side of SIDES) {
    for (const id of Object.keys(s.shown[side])) if (s.shown[side][id] <= k) delete s.shown[side][id];
    for (const id of Object.keys(s.marks[side])) if (s.marks[side][id].until <= k) delete s.marks[side][id];
  }
  s.acted = [];
  s.active = null;
  s.turnIndex = k + 1;
  if (s.turnIndex >= TURNS_EACH * 2) {
    const g = aliveOf(s, 'green').reduce((n, u) => n + u.hp, 0);
    const b = aliveOf(s, 'brown').reduce((n, u) => n + u.hp, 0);
    s.result = g === b ? { winner: null, reason: `equal health after ${TURNS_EACH} turns each` }
      : { winner: g > b ? 'green' : 'brown', reason: `more health after ${TURNS_EACH} turns each` };
    s.phase = 'over';
  }
  refreshVision(s);
}

function settle(s: CarpetState): void {
  refreshVision(s);
  const g = aliveOf(s, 'green').length, b = aliveOf(s, 'brown').length;
  if (g === 0 || b === 0) {
    s.result = g === 0 && b === 0 ? { winner: null, reason: 'both sides knocked out' }
      : { winner: g === 0 ? 'brown' : 'green', reason: `all ${g === 0 ? 'Green' : 'Brown'} figures knocked out` };
    s.phase = 'over';
    s.active = null;
    return;
  }
  if (!s.active && s.acted.length >= turnLimit(s)) advance(s);
}

const isPoint = (v: unknown): v is { x: number; y: number } =>
  !!v && typeof v === 'object' && Number.isInteger((v as { x: unknown }).x) && Number.isInteger((v as { y: unknown }).y);

function placeUnits(s: CarpetState, side: Side, spots: { kind: Kind; x: number; y: number }[]): string | null {
  if (!Array.isArray(spots)) return 'Place all 8 figures';
  if (spots.length !== ROSTER.length) return 'Place all 8 figures';
  if (!spots.every(p => !!p && typeof p === 'object' && (ROSTER as string[]).includes(p.kind))) return 'Each figure needs a valid kind';
  const want = [...ROSTER].sort().join(',');
  if ([...spots.map(p => p.kind)].sort().join(',') !== want) return 'The army is 3 Troopers, a Dasher, a Longshot, a Lobber, a Bulwark and a Patcher';
  const seen = new Set<number>();
  for (const p of spots) {
    if (!Number.isInteger(p.x) || !Number.isInteger(p.y) || !inBoard(p.x, p.y)) return 'A square is off the carpet';
    if (!homeRows(side).includes(p.y)) return 'Place your figures in your back three rows';
    if (OBS.has(idx(p.x, p.y))) return 'A figure cannot go on a book, block or sock';
    if (seen.has(idx(p.x, p.y))) return 'Two figures cannot share a square';
    seen.add(idx(p.x, p.y));
  }
  s.units = s.units.filter(u => u.side !== side).concat(spots.map((p, i) => ({
    id: `${side}-${i}`, side, kind: p.kind, x: p.x, y: p.y, hp: STATS[p.kind].hp,
  })));
  s.placed[side] = true;
  if (s.placed.green && s.placed.brown) {
    s.phase = 'play';
    s.turnIndex = 0;
    s.log.push({ by: s.first, text: `Battle begins. ${label(s.first)} goes first.`, foe: `Battle begins. ${label(s.first)} goes first.`, watch: `Battle begins. ${label(s.first)} goes first.` });
    refreshVision(s);
  }
  return null;
}

/** A random legal layout, from the room's random source (never from the browser). */
function randomSpots(side: Side, ctx: GameContext): { kind: Kind; x: number; y: number }[] {
  const cells: [number, number][] = [];
  for (const y of homeRows(side)) for (let x = 0; x < COLS; x++) if (!OBS.has(idx(x, y))) cells.push([x, y]);
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(ctx.random() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  return ROSTER.map((kind, i) => ({ kind, x: cells[i][0], y: cells[i][1] }));
}

// ---------------------------------------------------------------- what each seat may see

/** A figure id the viewer may know about: their own, or an enemy they see or that flashed for them. */
function viewerMayKnow(s: CarpetState, viewer: Side, id: string): boolean {
  return id.startsWith(`${viewer}-`) || s.vis[viewer].includes(id) || s.shown[viewer][id] !== undefined;
}

function viewFor(s: CarpetState, viewer: Side | null): CarpetView {
  const k = s.turnIndex;
  const playing = s.phase === 'play';
  const turn = playing ? sideOfTurn(s, k) : null;
  const units: ViewUnit[] = [];
  for (const u of s.units) {
    const max = STATS[u.kind].hp;
    if (viewer === null) {
      units.push({ id: u.id, side: u.side, kind: u.kind, x: u.x, y: u.y, hp: u.hp, max, mark: 'all' });
      continue;
    }
    if (u.side === viewer) {
      units.push({ id: u.id, side: u.side, kind: u.kind, x: u.x, y: u.y, hp: u.hp, max, mark: u.hp > 0 ? 'own' : 'out' });
      continue;
    }
    if (u.hp <= 0) {
      if (playing || s.phase === 'over') units.push({ id: u.id, side: u.side, kind: u.kind, x: null, y: null, hp: 0, max, mark: 'out' });
      continue;
    }
    if (!playing) continue; // setup: enemy placements stay hidden
    if (s.vis[viewer].includes(u.id)) {
      units.push({ id: u.id, side: u.side, kind: u.kind, x: u.x, y: u.y, hp: u.hp, max, mark: 'seen' });
    } else if (s.shown[viewer][u.id] !== undefined) {
      units.push({ id: u.id, side: u.side, kind: u.kind, x: u.x, y: u.y, hp: u.hp, max, mark: 'shown' });
    } else if (s.marks[viewer][u.id]) {
      const m = s.marks[viewer][u.id];
      units.push({ id: u.id, side: u.side, kind: u.kind, x: m.x, y: m.y, hp: null, max, mark: 'last' });
    }
  }
  if (s.phase === 'over') {
    // After the game everything is open (replay will come with its own view).
    for (const u of s.units) if (u.side !== viewer && viewer !== null && !units.some(v => v.id === u.id)) {
      units.push({ id: u.id, side: u.side, kind: u.kind, x: u.x, y: u.y, hp: u.hp, max: STATS[u.kind].hp, mark: 'all' });
    }
  }

  const options: CarpetView['options'] = {};
  if (viewer && playing && turn === viewer && !s.result) {
    for (const u of aliveOf(s, viewer)) {
      const isActive = s.active?.unit === u.id;
      if (s.active && !isActive) continue;
      if (!isActive && (s.acted.includes(u.id) || s.acted.length >= turnLimit(s))) continue;
      const budget = isActive ? s.active!.left : STATS[u.kind].move;
      const { cost } = reach(s, viewer, u, budget);
      const moves = [...cost.entries()]
        .filter(([i]) => i !== idx(u.x, u.y))
        .map(([i, c]) => ({ x: i % COLS, y: Math.floor(i / COLS), cost: c }));
      const shots: { x: number; y: number; lob: boolean }[] = [];
      const canFire = u.kind !== 'Patcher' && !(isActive && s.active!.fired) && !(u.kind === 'Longshot' && isActive && s.active!.moved);
      if (canFire) {
        if (u.kind === 'Lobber') {
          for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
            const d = dist(u.x, u.y, x, y);
            if (d >= 2 && d <= STATS.Lobber.range) shots.push({ x, y, lob: true });
          }
        } else {
          for (const e of aliveOf(s, other(viewer))) {
            if (!s.vis[viewer].includes(e.id)) continue;
            const d = dist(u.x, u.y, e.x, e.y);
            if (d < STATS[u.kind].minRange || d > STATS[u.kind].range) continue;
            if (!clearLine(u.x, u.y, e.x, e.y)) continue;
            shots.push({ x: e.x, y: e.y, lob: false });
          }
        }
      }
      options[u.id] = { moves, shots };
    }
  }

  return {
    fog: s.fog,
    phase: s.phase,
    you: viewer,
    placed: s.placed,
    first: playing || s.phase === 'over' ? s.first : null,
    turn,
    turnIndex: k,
    turnsEach: TURNS_EACH,
    limit: playing ? turnLimit(s) : 0,
    acted: viewer === null ? s.acted : s.acted.filter(id => viewerMayKnow(s, viewer, id)),
    active: viewer === null || s.active?.unit.startsWith(`${viewer}-`) ? s.active : null,
    units,
    options,
    terrain: TERRAIN,
    log: s.log
      .filter(l => viewer === null || l.by === viewer || l.foe !== null)
      .map(l => (viewer === null ? l.watch : l.by === viewer ? l.text : (l.foe as string))),
    result: s.result,
  };
}

// ---------------------------------------------------------------- the game

export const carpetCommand: GameModule<CarpetState, CarpetConfig> = {
  id: 'carpetcommand',
  name: 'Carpet Command',
  description: 'Toy soldiers, Green against Brown, across a child\u2019s bedroom floor. Fog of war can be turned off.',
  howToPlay: {
    goal: 'Knock out every enemy figure, or have the most health left after 15 turns each.',
    sections: [
      { title: 'Setting up', points: [
        'Place your eight figures in your back three rows, out of sight. Use \u201cPlace for me\u201d to let the game choose.',
        'Both sides place at once. The battle starts when both are ready.',
        'The host picks Fog of war on or off before the match.',
      ] },
      { title: 'Taking turns', points: [
        'Green or Brown goes first, chosen at random. The first turn activates two figures; every turn after activates up to three.',
        'Each activation: move (up to the figure\u2019s move, straight across squares, not through figures or obstacles), then fire or heal. Either is optional.',
        'Done ends an activation. A figure can act only once a turn.',
      ] },
      { title: 'Fire and cover', points: [
        'You can shoot an enemy your team can see, within range and with a clear line (books block the line; figures and blocks do not).',
        'No dice: a shot in range always hits. Cover takes 1 off the damage (never below 1): a figure on a sock, a block beside it, or a friend\u2019s Bulwark in front of it.',
        'A Lobber\u2019s mortar goes over obstacles and can land on an unseen square; it hits the square for 2 and its neighbours for 1.',
      ] },
      { title: 'Fog of war', points: [
        'You see only what your figures can see, and what has flashed or been bumped into. Faded markers show where an enemy was last seen.',
        'A figure at 0 health tips over and is out. Knock-outs are announced to both sides.',
      ] },
    ],
  },
  seats: [
    { id: 'green', label: 'Green' },
    { id: 'brown', label: 'Brown' },
  ],
  defaultConfig: { fog: true },
  parseConfig: (raw) => ({ fog: (raw as { fog?: unknown } | null)?.fog !== false }),
  describeConfig: (c) => (c.fog ? 'Fog of war on' : 'Fog of war off'),

  create(config, _now, ctx) {
    return {
      fog: config.fog,
      phase: 'setup',
      first: ctx.random() < 0.5 ? 'green' : 'brown',
      placed: { green: false, brown: false },
      units: [],
      turnIndex: 0,
      acted: [],
      active: null,
      vis: { green: [], brown: [] },
      shown: { green: {}, brown: {} },
      marks: { green: {}, brown: {} },
      log: [],
      result: null,
    };
  },

  act(state, seat, raw, _now, ctx) {
    if (!SIDES.includes(seat as Side)) return { error: 'Not a Carpet Command seat' };
    const side = seat as Side;
    if (state.phase === 'over' || state.result) return { error: 'The game is over' };
    const a = raw as CarpetAction;
    if (!a || typeof a !== 'object') return { error: 'Unknown move' };
    const s = structuredClone(state);

    if (a?.type === 'resign') {
      s.result = { winner: other(side), reason: 'resignation' };
      s.phase = 'over';
      s.active = null;
      return { state: s };
    }

    if (s.phase === 'setup') {
      if (a?.type === 'place') {
        const err = placeUnits(s, side, a.units);
        return err ? { error: err } : { state: s };
      }
      if (a?.type === 'placeForMe') {
        const err = placeUnits(s, side, randomSpots(side, ctx));
        return err ? { error: err } : { state: s };
      }
      return { error: 'Place your figures first' };
    }

    if (sideOfTurn(s, s.turnIndex) !== side) return { error: 'It isn\u2019t your turn' };

    switch (a?.type) {
      case 'move': {
        if (typeof a.unit !== 'string' || !isPoint(a.to)) return { error: 'Pick a figure and a square' };
        const err = activate(s, side, a.unit);
        if (err) return { error: err };
        const act = s.active as Activation;
        const u = byId(s, a.unit) as Unit;
        if (act.fired && u.kind !== 'Dasher') return { error: 'It has already fired' };
        if (u.kind === 'Longshot' && act.fired) return { error: 'The Longshot moves or fires, not both' };
        const r = route(s, side, u, a.to, act.left);
        if ('error' in r) return { error: r.error };
        const moved = r.x !== u.x || r.y !== u.y;
        u.x = r.x;
        u.y = r.y;
        act.left -= r.cost;
        if (moved) act.moved = true;
        const where = `${label(side)} ${u.kind}`;
        if (r.bumped) {
          s.shown[side][r.bumped.id] = nextTurnOf(s, side, s.turnIndex);
          const spot = `${label(r.bumped.side)} ${r.bumped.kind}`;
          s.log.push({ by: side, text: `${where} stopped and spotted a ${spot}.`, foe: null, watch: `${where} stopped and spotted a ${spot}.` });
        } else if (moved) {
          s.log.push({ by: side, text: `${where} moved.`, foe: null, watch: `${where} moved.` });
        }
        settle(s);
        return { state: s };
      }
      case 'fire': {
        if (typeof a.unit !== 'string' || !isPoint(a.at)) return { error: 'Pick a figure and a target square' };
        const err = activate(s, side, a.unit);
        if (err) return { error: err };
        const act = s.active as Activation;
        const u = byId(s, a.unit) as Unit;
        const st = STATS[u.kind];
        if (u.kind === 'Patcher') return { error: 'A Patcher heals, it does not fire' };
        if (act.fired) return { error: 'It has already fired' };
        if (u.kind === 'Longshot' && act.moved) return { error: 'The Longshot moves or fires, not both' };
        if (!inBoard(a.at.x, a.at.y)) return { error: 'That square is off the carpet' };
        const d = dist(u.x, u.y, a.at.x, a.at.y);
        if (u.kind === 'Lobber') {
          if (d < st.minRange || d > st.range) return { error: 'Out of mortar range (2 to 5 squares)' };
          lob(s, side, u, a.at);
        } else {
          const e = unitAt(s, a.at.x, a.at.y);
          if (!e || e.side === side) return { error: 'No enemy there' };
          if (!s.vis[side].includes(e.id)) return { error: 'Your team cannot see that figure' };
          if (d < st.minRange || d > st.range) return { error: 'Out of range' };
          if (!clearLine(u.x, u.y, e.x, e.y)) return { error: 'A book is in the way' };
          shoot(s, side, u, e);
        }
        act.fired = true;
        if (u.kind === 'Dasher') act.left = Math.min(act.left, 1); // a Dasher may step once more after firing
        else s.active = null;
        settle(s);
        return { state: s };
      }
      case 'heal': {
        if (typeof a.unit !== 'string' || typeof a.target !== 'string') return { error: 'Pick a Patcher and a friend' };
        const err = activate(s, side, a.unit);
        if (err) return { error: err };
        const u = byId(s, a.unit) as Unit;
        if (u.kind !== 'Patcher') return { error: 'Only a Patcher heals' };
        const t = byId(s, a.target);
        if (!t || t.side !== side || t.hp <= 0) return { error: 'Heal a living friend' };
        if (t.id === u.id) return { error: 'A Patcher cannot heal itself' };
        if (dist(u.x, u.y, t.x, t.y) !== 1) return { error: 'Heal a friend right beside the Patcher' };
        if (t.hp >= STATS[t.kind].hp) return { error: 'That figure is already at full health' };
        t.hp = Math.min(STATS[t.kind].hp, t.hp + PATCH);
        s.log.push({ by: side, text: `${label(side)} Patcher healed a ${t.kind} to ${t.hp}.`, foe: null, watch: `${label(side)} Patcher healed a ${t.kind} to ${t.hp}.` });
        s.active = null;
        settle(s);
        return { state: s };
      }
      case 'done': {
        if (!s.active) return { error: 'Nothing to finish' };
        s.active = null;
        settle(s);
        return { state: s };
      }
      case 'endTurn': {
        if (s.active) return { error: 'Finish the figure you are moving first (Done)' };
        advance(s);
        settle(s);
        return { state: s };
      }
      default:
        return { error: 'Unknown move' };
    }
  },

  turn(state) {
    if (state.phase === 'setup') return SIDES.filter(x => !state.placed[x]);
    if (state.phase === 'over' || state.result) return [];
    return [sideOfTurn(state, state.turnIndex)];
  },

  timeout(state, seat, _now, ctx) {
    const s = structuredClone(state);
    const side = seat as Side;
    if (s.phase === 'setup') {
      if (!s.placed[side]) placeUnits(s, side, randomSpots(side, ctx));
      return s;
    }
    if (sideOfTurn(s, s.turnIndex) === side) {
      s.active = null;
      advance(s);
      settle(s);
    }
    return s;
  },

  tick: (state) => state,
  nextDeadline: () => null,
  result: (state) => state.result,

  view(state, _now, viewer) {
    return viewFor(state, viewer as Side | null);
  },
};
