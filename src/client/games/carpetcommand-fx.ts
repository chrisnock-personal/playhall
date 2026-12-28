// Feedback effects for Carpet Command: hits, knock-outs and shots. They are worked out only from the two views a
// seat has been sent (before and after a change), so nothing is shown that the seat could not already see. A hidden
// enemy's health is never sent, so a hit on one is not announced; a knock-out of an enemy is shown only when that
// enemy was visible before it fell.

import type { CarpetView } from '../../shared/games/carpetcommand';

export type FxKind = 'hit' | 'out' | 'shot' | 'flash';

export interface Fx {
  id: number;
  kind: FxKind;
  x: number;
  y: number;
  /** For a shot: where the shooter stands. */
  fromX?: number;
  fromY?: number;
  /** Health taken, for a hit. */
  dmg?: number;
}

/** The square a shot went from and to, kept by the seat that fired (only that seat knows its own aim). */
export interface PendingShot { from: { x: number; y: number }; to: { x: number; y: number } }

let nextId = 1;

/**
 * Effects for the change from `prev` to `next` as seen by one seat. `pending` is the shot this seat just fired, if any.
 * A figure whose health went down and is still visible shows a hit with the damage taken; one that fell shows an out
 * as well, at the square it was last seen on. A shot the other side fired shows a flash at the shooter (the view marks
 * a figure that just fired as `shown` for the target side).
 */
export function diffFx(prev: CarpetView | null, next: CarpetView, pending: PendingShot | null = null): Fx[] {
  if (!prev) return [];
  const after = new Map(next.units.map(u => [u.id, u]));
  const fx: Fx[] = [];

  for (const p of prev.units) {
    if (p.hp === null || p.x === null || p.y === null) continue; // no visible health before: nothing to compare
    const n = after.get(p.id);
    const nowHp = n && n.hp !== null ? n.hp : null;
    if (nowHp !== null && nowHp < p.hp) {
      fx.push({ id: nextId++, kind: 'hit', x: p.x, y: p.y, dmg: p.hp - nowHp });
    }
    // Health 0 means knocked out (the view keeps a fallen figure of yours with health 0, and an enemy's with 0 once seen).
    // A visible enemy that is simply no longer in the view is fog, not a knock-out, so it shows nothing.
    if (nowHp === 0 && p.hp > 0) fx.push({ id: nextId++, kind: 'out', x: p.x, y: p.y });
  }

  if (pending) {
    fx.push({ id: nextId++, kind: 'shot', x: pending.to.x, y: pending.to.y, fromX: pending.from.x, fromY: pending.from.y });
    if (hitAt(prev, next, pending.to)) fx.push({ id: nextId++, kind: 'flash', x: pending.to.x, y: pending.to.y });
  }

  // The other side fired: the view marks the shooter as `shown` for us (a muzzle flash). Show it at the shooter.
  for (const n of next.units) {
    if (n.side === next.you || n.mark !== 'shown' || n.x === null || n.y === null) continue;
    const was = prev.units.find(u => u.id === n.id);
    if (!was || was.mark !== 'shown') fx.push({ id: nextId++, kind: 'flash', x: n.x, y: n.y });
  }
  return fx;
}

/** True when a figure that stood on `at` before lost health (or fell) in `next`. */
function hitAt(prev: CarpetView, next: CarpetView, at: { x: number; y: number }): boolean {
  return prev.units.some(p => {
    if (p.x !== at.x || p.y !== at.y || p.hp === null) return false;
    const n = next.units.find(u => u.id === p.id);
    return !!n && n.hp !== null && n.hp < p.hp;
  });
}
