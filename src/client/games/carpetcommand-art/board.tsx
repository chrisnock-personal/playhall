// The isometric floor, drawn the way the approved mock draws it (toy-soldiers/fog_and_units.py, terrain_v5.py).
// The board is sized to the width it is given, so tiles and tap circles are real screen pixels.
import type { ReactElement } from 'react';
import { COLS, ROWS, TERRAIN, type Kind, type Side, type Terrain } from '../../../shared/games/carpetcommand';
import { SCALE, SPRITES } from './sprites';

type Pt = { x: number; y: number };
export type Proj = (c: number, r: number) => Pt;

export interface Geo {
  W: number; H: number; tw: number; th: number; figH: number; P: Proj;
}

const PAD = 8;
/** Board geometry for a given screen width: tile width fills the width; figures stand about 1.16 tiles tall. */
export function geo(width: number): Geo {
  const tw = ((width - 2 * PAD) * 2) / (COLS + ROWS);
  const th = tw / 2;
  const figH = Math.min(42, tw * 1.16);
  const ox = PAD + (ROWS * tw) / 2;
  const oy = figH * 1.1 + PAD;
  const P: Proj = (c, r) => ({ x: ox + ((c - r) * tw) / 2, y: oy + ((c + r) * th) / 2 });
  const W = ox + (COLS * tw) / 2 + PAD;
  const H = oy + ((COLS + ROWS) * th) / 2 + PAD;
  return { W, H, tw, th, figH, P };
}

const CARPET = '#7f9cb5';
const CARPET_LINE = '#6b879f';
const SHADOW = '#1b2330';
export const FOG = '#0b0d10';

const f = (n: number) => n.toFixed(1);
const poly = (ps: Pt[]) => ps.map(p => `${f(p.x)},${f(p.y)}`).join(' ');
const lift = (P: Proj, c: number, r: number, z: number): Pt => {
  const p = P(c, r);
  return { x: p.x, y: p.y - z };
};

/** Shared defs for the carpet pattern and the soft shadow. One per board. */
export function BoardDefs(): ReactElement {
  return (
    <defs>
      <pattern id="cc-carpet" width="6" height="6" patternUnits="userSpaceOnUse">
        <rect width="6" height="6" fill={CARPET} />
        <circle cx="1.5" cy="1.5" r="0.7" fill="#90acc2" opacity="0.55" />
        <circle cx="4.5" cy="4.2" r="0.6" fill="#6f8ba3" opacity="0.5" />
      </pattern>
      <filter id="cc-soft" x="-30%" y="-30%" width="160%" height="160%">
        <feGaussianBlur stdDeviation="2.2" />
      </filter>
    </defs>
  );
}

/** The carpet under every square. */
export function Floor({ g }: { g: Geo }): ReactElement {
  const cells: ReactElement[] = [];
  for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++) {
    cells.push(
      <polygon key={`f${c},${r}`} points={poly(square(g, c, r))}
        fill="url(#cc-carpet)" stroke={CARPET_LINE} strokeWidth={0.6} />,
    );
  }
  return <>{cells}</>;
}

/** The four corners of a square on the floor. */
export const square = (g: Geo, c: number, r: number): Pt[] => [g.P(c, r), g.P(c + 1, r), g.P(c + 1, r + 1), g.P(c, r + 1)];

/** Tints or outlines on squares (move, fire, setup, fog). Never takes taps. */
export function Cells({ g, cells, name }: {
  g: Geo; cells: { c: number; r: number; fill?: string; opacity?: number; stroke?: string }[]; name?: string;
}): ReactElement {
  return (
    <>
      {cells.map(({ c, r, fill, opacity, stroke }) => (
        <polygon key={`${c},${r}`} points={poly(square(g, c, r))} fill={fill ?? 'none'} opacity={opacity}
          stroke={stroke} strokeWidth={stroke ? 2 : undefined} strokeDasharray={stroke === '#f2a8a8' ? '4 3' : undefined}
          className={name ? `cc-tint ${name}` : undefined} pointerEvents="none" />
      ))}
    </>
  );
}

function Box({ P, c0, r0, c1, r1, z0, z1, top, left, right }: {
  P: Proj; c0: number; r0: number; c1: number; r1: number; z0: number; z1: number; top: string; left: string; right: string;
}): ReactElement {
  const at = (c: number, r: number, z: number) => lift(P, c, r, z);
  const stroke = '#1a1f26';
  return (
    <>
      <polygon points={poly([at(c1, r0, z0), at(c1, r1, z0), at(c1, r1, z1), at(c1, r0, z1)])} fill={right} stroke={stroke} strokeWidth={0.6} />
      <polygon points={poly([at(c0, r1, z0), at(c1, r1, z0), at(c1, r1, z1), at(c0, r1, z1)])} fill={left} stroke={stroke} strokeWidth={0.6} />
      <polygon points={poly([at(c0, r0, z1), at(c1, r0, z1), at(c1, r1, z1), at(c0, r1, z1)])} fill={top} stroke={stroke} strokeWidth={0.6} />
    </>
  );
}

function Shadow({ P, c0, r0, c1, r1 }: { P: Proj; c0: number; r0: number; c1: number; r1: number }): ReactElement {
  const ps = [P(c0 + 0.05, r0 + 0.1), P(c1 + 0.25, r0 + 0.05), P(c1 + 0.3, r1 + 0.25), P(c0 + 0.15, r1 + 0.3)];
  return <polygon points={poly(ps)} fill={SHADOW} opacity={0.35} filter="url(#cc-soft)" />;
}

function Book({ g, c, r }: { g: Geo; c: number; r: number }): ReactElement {
  const { P, th } = g;
  const at = (cc: number, rr: number, z: number) => lift(P, cc, rr, z);
  const spineTop = P(c + 0.82, r + 0.3), spineBot = P(c + 0.82, r + 0.8);
  return (
    <g>
      <Shadow P={P} c0={c + 0.1} r0={r + 0.1} c1={c + 0.9} r1={r + 0.9} />
      <Box P={P} c0={c + 0.18} r0={r + 0.2} c1={c + 0.82} r1={r + 0.8} z0={0} z1={th * 0.95}
        top="#2f5d7a" left="#27506a" right="#e7d3a4" />
      <Box P={P} c0={c + 0.22} r0={r + 0.26} c1={c + 0.78} r1={r + 0.74} z0={th * 0.95} z1={th * 1.85}
        top="#b5452f" left="#973a28" right="#efe0b8" />
      <polygon fill="#f3e3b5" opacity={0.85}
        points={poly([at(c + 0.3, r + 0.36, th * 1.85), at(c + 0.7, r + 0.36, th * 1.85), at(c + 0.7, r + 0.64, th * 1.85), at(c + 0.3, r + 0.64, th * 1.85)])} />
      <line x1={spineTop.x} y1={spineTop.y - th * 0.5} x2={spineBot.x} y2={spineBot.y - th * 0.5} stroke="#1a3446" strokeWidth={1} />
    </g>
  );
}

function Block({ g, c, r }: { g: Geo; c: number; r: number }): ReactElement {
  const { P, th } = g;
  const studs: [number, number][] = [[0.32, 0.32], [0.68, 0.32], [0.32, 0.68], [0.68, 0.68]];
  return (
    <g>
      <Shadow P={P} c0={c + 0.1} r0={r + 0.1} c1={c + 0.9} r1={r + 0.9} />
      <Box P={P} c0={c + 0.2} r0={r + 0.2} c1={c + 0.8} r1={r + 0.8} z0={0} z1={th * 0.9}
        top="#e0493a" left="#b8392d" right="#c93f31" />
      {studs.map(([dc, dr]) => {
        const p = P(c + dc, r + dr);
        return <ellipse key={`${dc},${dr}`} cx={p.x} cy={p.y - th * 0.9} rx={th * 0.22} ry={th * 0.12} fill="#f25b4c" stroke="#8f2b22" strokeWidth={0.5} />;
      })}
    </g>
  );
}

function Sock({ g, c, r }: { g: Geo; c: number; r: number }): ReactElement {
  const { P, th } = g;
  const z = th * 0.18;
  const a = lift(P, c + 0.3, r + 0.3, z), m = lift(P, c + 0.5, r + 0.45, z), t = lift(P, c + 0.72, r + 0.7, z);
  const d = `M${f(a.x)},${f(a.y)} L${f(m.x)},${f(m.y)} L${f(t.x)},${f(t.y)}`;
  const w = th * 0.62;
  const cuff = { x: a.x + (m.x - a.x) * 0.22, y: a.y + (m.y - a.y) * 0.22 };
  return (
    <g>
      <path d={d} transform="translate(3 4)" stroke={SHADOW} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" fill="none" opacity={0.35} filter="url(#cc-soft)" />
      <path d={d} stroke="#4e9a8c" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d={d} stroke="#e7d37a" strokeWidth={w * 0.95} strokeDasharray={`${f(th * 0.18)} ${f(th * 0.42)}`} fill="none" opacity={0.75} />
      <path d={`M${f(a.x)},${f(a.y)} L${f(cuff.x)},${f(cuff.y)}`} stroke="#2d6257" strokeWidth={w * 1.12} strokeLinecap="butt" fill="none" />
      <ellipse cx={m.x + th * 0.14} cy={m.y + th * 0.16} rx={th * 0.22} ry={th * 0.16} fill="#3f8a7c" stroke="#2d6257" strokeWidth={0.5} />
    </g>
  );
}

/** The obstacles, back to front (higher c + r is nearer the viewer), as the mock draws them. */
export function Obstacles({ g, only }: { g: Geo; only?: Terrain }): ReactElement {
  const sorted = [...TERRAIN].filter(t => !only || t.kind === only).sort((a, b) => a.x + a.y - (b.x + b.y));
  return (
    <>
      {sorted.map(t => {
        const k = `${t.x},${t.y}`;
        if (t.kind === 'book') return <Book key={k} g={g} c={t.x} r={t.y} />;
        if (t.kind === 'block') return <Block key={k} g={g} c={t.x} r={t.y} />;
        return <Sock key={k} g={g} c={t.x} r={t.y} />;
      })}
    </>
  );
}

/** A figure's sprite, its feet at the centre of the square (sprites_v4.py figure()). */
export function figureBox(g: Geo, c: number, r: number, kind: Kind, side: Side) {
  const p = g.P(c + 0.5, r + 0.5);
  const team = side === 'brown' ? 'tan' : 'green';
  const sp = SPRITES[team][kind];
  const h = g.figH * 1.25 * (SCALE[kind] ?? 1);
  const w = h * sp.aspect;
  return { x: p.x - w / 2, y: p.y + g.figH * 0.15 - h, w, h, src: sp.src, cx: p.x, cy: p.y };
}
