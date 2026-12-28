import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CarpetView, ViewUnit } from '../../shared/games/carpetcommand';
import { diffFx } from './carpetcommand-fx';

// Minimal views: only the fields diffFx reads.
const unit = (over: Partial<ViewUnit> & { id: string; side: 'green' | 'brown' }): ViewUnit => ({
  kind: 'Trooper', x: 0, y: 0, hp: 4, max: 4, mark: 'seen', ...over,
} as ViewUnit);
const view = (you: 'green' | 'brown', units: ViewUnit[]): CarpetView => ({ you, units } as unknown as CarpetView);
const kinds = (fx: { kind: string }[]) => fx.map(f => f.kind).sort();

test('a figure of yours that loses health shows a hit with the damage', () => {
  const before = view('green', [unit({ id: 'green-t', side: 'green', x: 0, y: 9, hp: 4, mark: 'own' })]);
  const after = view('green', [unit({ id: 'green-t', side: 'green', x: 0, y: 9, hp: 2, mark: 'own' })]);
  const fx = diffFx(before, after);
  assert.deepEqual(fx.map(f => [f.kind, f.x, f.y, f.dmg]), [['hit', 0, 9, 2]]);
});

test('a hidden enemy (health not sent) is not announced: no hit, no knock-out', () => {
  const before = view('green', [unit({ id: 'brown-b', side: 'brown', x: 0, y: 3, hp: null, mark: 'last' })]);
  const after = view('green', [unit({ id: 'brown-b', side: 'brown', x: 0, y: 3, hp: null, mark: 'last' })]);
  assert.deepEqual(diffFx(before, after), []);
});

test('an enemy seen and hit shows the hit; knocked out while seen shows the out at its last square', () => {
  const before = view('green', [unit({ id: 'brown-b', side: 'brown', x: 0, y: 3, hp: 2, mark: 'seen' })]);
  const after = view('green', [unit({ id: 'brown-b', side: 'brown', x: null, y: null, hp: 0, mark: 'out' })]);
  const fx = diffFx(before, after);
  assert.deepEqual(kinds(fx), ['hit', 'out']);
  assert.deepEqual(fx.find(f => f.kind === 'out'), { id: fx.find(f => f.kind === 'out')!.id, kind: 'out', x: 0, y: 3 });
});

test('an enemy that drops out of view through fog is not reported as knocked out', () => {
  const before = view('green', [unit({ id: 'brown-b', side: 'brown', x: 0, y: 3, hp: 4, mark: 'seen' })]);
  const after = view('green', []);
  assert.deepEqual(diffFx(before, after), []);
});

test('a shot fired by this seat shows the shot; a hit adds a flash on the target', () => {
  const before = view('green', [
    unit({ id: 'green-t', side: 'green', x: 0, y: 6, hp: 4, mark: 'own' }),
    unit({ id: 'brown-b', side: 'brown', x: 0, y: 3, hp: 4, mark: 'seen' }),
  ]);
  const hit = view('green', [
    unit({ id: 'green-t', side: 'green', x: 0, y: 6, hp: 4, mark: 'own' }),
    unit({ id: 'brown-b', side: 'brown', x: 0, y: 3, hp: 2, mark: 'seen' }),
  ]);
  const fx = diffFx(before, hit, { from: { x: 0, y: 6 }, to: { x: 0, y: 3 } });
  assert.deepEqual(kinds(fx), ['flash', 'hit', 'shot']);
  const shot = fx.find(f => f.kind === 'shot')!;
  assert.deepEqual([shot.fromX, shot.fromY, shot.x, shot.y], [0, 6, 0, 3]);
});

test('a miss shows the shot but no flash on the target', () => {
  const before = view('green', [
    unit({ id: 'green-t', side: 'green', x: 0, y: 6, hp: 4, mark: 'own' }),
    unit({ id: 'brown-b', side: 'brown', x: 0, y: 3, hp: 4, mark: 'seen' }),
  ]);
  assert.deepEqual(kinds(diffFx(before, before, { from: { x: 0, y: 6 }, to: { x: 0, y: 3 } })), ['shot']);
});

test('the other side fired: a newly shown shooter gets a flash where it stands', () => {
  const before = view('green', [unit({ id: 'brown-b', side: 'brown', x: 0, y: 3, hp: null, mark: 'last' })]);
  const after = view('green', [unit({ id: 'brown-b', side: 'brown', x: 0, y: 3, hp: null, mark: 'shown' })]);
  assert.deepEqual(diffFx(before, after).map(f => [f.kind, f.x, f.y]), [['flash', 0, 3]]);
});

test('no earlier view means nothing to show', () => {
  assert.deepEqual(diffFx(null, view('green', [])), []);
});
