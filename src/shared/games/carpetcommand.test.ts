import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carpetCommand, refreshVision, type CarpetState, type CarpetView, type Side, type Kind } from './carpetcommand';

const ctx = { seats: ['green', 'brown'], random: () => 0.1 }; // random 0.1: green goes first
const GREEN: { kind: Kind; x: number; y: number }[] = [
  { kind: 'Trooper', x: 0, y: 9 }, { kind: 'Trooper', x: 4, y: 9 }, { kind: 'Trooper', x: 7, y: 9 },
  { kind: 'Dasher', x: 2, y: 8 }, { kind: 'Longshot', x: 9, y: 9 }, { kind: 'Lobber', x: 3, y: 7 },
  { kind: 'Bulwark', x: 6, y: 8 }, { kind: 'Patcher', x: 10, y: 8 },
];
const BROWN = GREEN.map(p => ({ kind: p.kind, x: 11 - p.x, y: 9 - p.y }));

function ready(fog = true): CarpetState {
  let s = carpetCommand.create({ fog }, 0, ctx);
  let r = carpetCommand.act(s, 'green', { type: 'place', units: GREEN }, 1, ctx);
  if ('error' in r) throw new Error(r.error);
  s = r.state;
  r = carpetCommand.act(s, 'brown', { type: 'place', units: BROWN }, 2, ctx);
  if ('error' in r) throw new Error(r.error);
  return r.state;
}

/** A play state with the given figures (test scenarios): both sides keep their roster ids. */
function scene(fog: boolean, green: [string, Kind, number, number][], brown: [string, Kind, number, number][]): CarpetState {
  const s = ready(fog);
  s.units = [
    ...green.map(([id, kind, x, y]) => ({ id: `green-${id}`, side: 'green' as Side, kind, x, y, hp: 0 })),
    ...brown.map(([id, kind, x, y]) => ({ id: `brown-${id}`, side: 'brown' as Side, kind, x, y, hp: 0 })),
  ].map(u => ({ ...u, hp: { Trooper: 4, Dasher: 3, Longshot: 3, Lobber: 4, Bulwark: 7, Patcher: 3 }[u.kind] }));
  s.turnIndex = 0;
  s.acted = [];
  s.active = null;
  s.marks = { green: {}, brown: {} };
  s.shown = { green: {}, brown: {} };
  refreshVision(s);
  return s;
}

const act = (s: CarpetState, seat: Side, action: unknown) => carpetCommand.act(s, seat, action, 0, ctx);
const ok = (r: ReturnType<typeof act>): CarpetState => {
  if ('error' in r) throw new Error(r.error);
  return r.state;
};
const view = (s: CarpetState, who: Side | null): CarpetView => carpetCommand.view(s, 0, who) as CarpetView;

test('both sides place, then play starts and green (random first) gets two activations', () => {
  const s = ready();
  assert.equal(s.phase, 'play');
  assert.equal(s.first, 'green');
  assert.equal(view(s, 'green').limit, 2);
});

test('placement must be exact: eight figures, back three rows, no obstacles, no shared squares', () => {
  const s = carpetCommand.create({ fog: true }, 0, ctx);
  const bad = (units: typeof GREEN) => carpetCommand.act(s, 'green', { type: 'place', units }, 0, ctx);
  assert.ok('error' in bad(GREEN.slice(1)));
  assert.ok('error' in bad(GREEN.map((p, i) => (i === 0 ? { ...p, y: 6 } : p))), 'row 6 is not a back row');
  assert.ok('error' in bad(GREEN.map((p, i) => (i === 1 ? { ...p, x: 0, y: 9 } : p))), 'two figures on one square');
  assert.ok('error' in bad(GREEN.map((p, i) => (i === 3 ? { ...p, kind: 'Trooper' } : p))), 'roster must match the army');
});

test('placeForMe makes a legal layout for the side that asks', () => {
  const s = carpetCommand.create({ fog: true }, 0, ctx);
  const r = carpetCommand.act(s, 'green', { type: 'placeForMe' }, 0, ctx);
  assert.ok(!('error' in r));
  const units = r.state.units.filter(u => u.side === 'green');
  assert.equal(units.length, 8);
  assert.ok(units.every(u => u.y >= 7));
  assert.equal(new Set(units.map(u => `${u.x},${u.y}`)).size, 8);
});

test('a player never sees hidden enemies; watchers see everything; fog off shows all', () => {
  const s = ready(true);
  const g = view(s, 'green');
  assert.ok(g.units.filter(u => u.side === 'brown' && u.x !== null).length === 0, 'no brown position is sent to green');
  assert.equal(g.units.filter(u => u.side === 'green').length, 8);
  const w = view(s, null);
  assert.equal(w.units.filter(u => u.mark === 'all').length, 16);
  const off = view(ready(false), 'green');
  assert.equal(off.units.filter(u => u.side === 'brown' && u.x !== null).length, 8);
});

test('setup hides enemy placements: a player sees only that the other side has placed', () => {
  let s = carpetCommand.create({ fog: true }, 0, ctx);
  s = ok(act(s, 'green', { type: 'place', units: GREEN }));
  const v = view(s, 'green');
  assert.equal(v.phase, 'setup');
  assert.equal(v.units.filter(u => u.side === 'brown').length, 0);
  assert.equal(v.placed.green, true);
  assert.equal(v.placed.brown, false);
});

test('move: a Trooper walks three squares, not four; figures and obstacles block', () => {
  const s = scene(false,
    [['t', 'Trooper', 0, 6]],
    [['b', 'Trooper', 11, 0]]);
  assert.ok('error' in act(s, 'green', { type: 'move', unit: 'green-t', to: { x: 0, y: 2 } }), 'four squares is too far');
  const moved = ok(act(s, 'green', { type: 'move', unit: 'green-t', to: { x: 0, y: 3 } }));
  assert.equal(byId(moved, 'green-t').y, 3);
});

test('a sock costs two movement, so a Trooper can reach it but not beyond', () => {
  // The sock is at (4,5) (mirror of (7,4)). From (4,7): (4,6) costs 1, (4,5) sock costs 2: total 3 = Trooper's move.
  const s = scene(false, [['t', 'Trooper', 4, 7]], [['b', 'Trooper', 11, 0]]);
  const r = ok(act(s, 'green', { type: 'move', unit: 'green-t', to: { x: 4, y: 5 } }));
  assert.equal(byId(r, 'green-t').y, 5);
  assert.ok('error' in act(s, 'green', { type: 'move', unit: 'green-t', to: { x: 4, y: 4 } }), 'past the sock is too far');
});

test('firing needs range, and a book on the line blocks the shot', () => {
  const s = scene(false, [['t', 'Trooper', 3, 6]], [['b', 'Trooper', 3, 2]]); // book at (3,4) between them
  assert.ok('error' in act(s, 'green', { type: 'fire', unit: 'green-t', at: { x: 3, y: 2 } }));
  const clear = scene(false, [['t', 'Trooper', 0, 6]], [['b', 'Trooper', 0, 2]]);
  const hit = ok(act(clear, 'green', { type: 'fire', unit: 'green-t', at: { x: 0, y: 2 } }));
  assert.equal(byId(hit, 'brown-b').hp, 2);
});

test('cover: a block beside the target on the shooter side takes one off the damage', () => {
  // Shooter at (5,5), target at (5,2), block at (5,3) between them is a cover square for the target.
  const s = scene(false, [['t', 'Trooper', 5, 5]], [['b', 'Trooper', 5, 2]]);
  const hit = ok(act(s, 'green', { type: 'fire', unit: 'green-t', at: { x: 5, y: 2 } }));
  assert.equal(byId(hit, 'brown-b').hp, 3, 'the cover takes 1 off the 2 damage');
});

test('a Longshot moves or fires, not both', () => {
  const s = scene(false, [['l', 'Longshot', 9, 9]], [['b', 'Trooper', 9, 3]]);
  const moved = ok(act(s, 'green', { type: 'move', unit: 'green-l', to: { x: 9, y: 8 } }));
  assert.ok('error' in act(moved, 'green', { type: 'fire', unit: 'green-l', at: { x: 9, y: 3 } }));
});

test('a Dasher may step once after firing; other figures end their activation at the shot', () => {
  const s = scene(false, [['d', 'Dasher', 0, 6], ['t', 'Trooper', 0, 9]], [['b', 'Trooper', 0, 3]]);
  const fired = ok(act(s, 'green', { type: 'fire', unit: 'green-d', at: { x: 0, y: 3 } }));
  assert.ok(fired.active, 'the Dasher is still active to step');
  const stepped = ok(act(fired, 'green', { type: 'move', unit: 'green-d', to: { x: 0, y: 5 } }));
  assert.equal(byId(stepped, 'green-d').y, 5, 'a single step after the shot');
  const solo = scene(false, [['t', 'Trooper', 0, 6]], [['b', 'Trooper', 0, 3]]);
  const t = ok(act(solo, 'green', { type: 'fire', unit: 'green-t', at: { x: 0, y: 3 } }));
  assert.equal(t.active, null, 'a Trooper ends its activation with the shot');
});

test('a Lobber lobs at an unseen square; the splash hits the neighbours', () => {
  // Brown Trooper at (1,4) is 6 away from the Lobber at (0,9): out of sight, but the lob ignores sight.
  // The landing square (1,5) is 5 away: in mortar range. Its neighbour (1,4) takes 1 splash damage.
  const s = scene(true, [['o', 'Lobber', 0, 9]], [['b', 'Trooper', 1, 4]]);
  assert.equal(view(s, 'green').units.some(u => u.id === 'brown-b' && u.mark === 'seen'), false);
  const r = ok(act(s, 'green', { type: 'fire', unit: 'green-o', at: { x: 1, y: 5 } }));
  assert.equal(byId(r, 'brown-b').hp, 3);
  assert.ok(view(r, 'brown').log.join(' ').includes('mortar'), 'the foe is told a mortar landed');
});

test('a Lobber out of mortar range is refused; in range it is allowed on any square', () => {
  const s = scene(true, [['o', 'Lobber', 0, 9]], [['b', 'Trooper', 11, 0]]);
  assert.ok('error' in act(s, 'green', { type: 'fire', unit: 'green-o', at: { x: 0, y: 8 } }), 'one square is too close');
  const lobbed = ok(act(s, 'green', { type: 'fire', unit: 'green-o', at: { x: 0, y: 5 } }));
  assert.equal(lobbed.active, null);
  assert.equal(lobbed.result, null);
});

test('a Patcher heals a friend right beside it, up to full health', () => {
  const s = scene(false, [['p', 'Patcher', 5, 8], ['t', 'Trooper', 5, 9]], [['b', 'Trooper', 11, 0]]);
  s.units.find(u => u.id === 'green-t')!.hp = 1;
  const r = ok(act(s, 'green', { type: 'heal', unit: 'green-p', target: 'green-t' }));
  assert.equal(byId(r, 'green-t').hp, 3);
  assert.equal(r.active, null);
});

test('fog: a figure seen and then gone leaves a faded last-seen marker with no health', () => {
  const s = scene(true, [['t', 'Trooper', 0, 6]], [['b', 'Trooper', 0, 2]]); // distance 4: seen
  assert.ok(view(s, 'green').units.some(u => u.id === 'brown-b' && u.mark === 'seen'));
  const moved = ok(act(s, 'green', { type: 'move', unit: 'green-t', to: { x: 0, y: 9 } })); // out of sight
  const marks = view(moved, 'green').units.filter(u => u.id === 'brown-b');
  assert.equal(marks.length, 1);
  assert.equal(marks[0].mark, 'last');
  assert.equal(marks[0].hp, null);
});

test('muzzle flash shows the shooter to the other side until the end of their next turn', () => {
  // Longshot at distance 7 is out of the brown Trooper's sight (4), but the shot still shows the Longshot.
  const s = scene(true, [['l', 'Longshot', 0, 9], ['t', 'Trooper', 0, 6]], [['b', 'Trooper', 0, 2]]); // the Trooper at (0,6) spots the target
  const fired = ok(act(s, 'green', { type: 'fire', unit: 'green-l', at: { x: 0, y: 2 } }));
  const bs = view(fired, 'brown');
  assert.ok(bs.units.some(u => u.id === 'green-l' && u.mark === 'shown'), 'the brown side sees the flash');
});

test('a side can only fire at what its team sees', () => {
  const s = scene(true, [['t', 'Trooper', 0, 9]], [['b', 'Trooper', 0, 3]]); // distance 6: out of the Trooper\u2019s sight of 4
  assert.ok('error' in act(s, 'green', { type: 'fire', unit: 'green-t', at: { x: 0, y: 3 } }));
});

test('knocking out every enemy figure wins at once', () => {
  const s = scene(false, [['t', 'Trooper', 0, 6]], [['b', 'Trooper', 0, 3]]);
  s.units = s.units.filter(u => u.side === 'green' || u.id === 'brown-b');
  s.units.find(u => u.id === 'brown-b')!.hp = 1;
  const r = ok(act(s, 'green', { type: 'fire', unit: 'green-t', at: { x: 0, y: 3 } }));
  assert.equal(r.result?.winner, 'green');
  assert.equal(r.phase, 'over');
});

test('after 15 turns each, the health lead decides and an equal total is a draw', () => {
  const s = scene(false, [['t', 'Trooper', 0, 9]], [['b', 'Trooper', 11, 0]]);
  s.turnIndex = 29; // the last turn (brown's)
  s.units.find(u => u.id === 'brown-b')!.hp = 2;
  const r = ok(act(s, 'brown', { type: 'endTurn' }));
  assert.equal(r.result?.winner, 'green');
  const t = scene(false, [['t', 'Trooper', 0, 9]], [['b', 'Trooper', 11, 0]]);
  t.turnIndex = 29;
  const draw = ok(act(t, 'brown', { type: 'endTurn' }));
  assert.equal(draw.result?.winner, null);
});

test('out of turn is refused; resigning ends the game for the other side', () => {
  const s = scene(false, [['t', 'Trooper', 0, 9]], [['b', 'Trooper', 11, 0]]);
  assert.ok('error' in act(s, 'brown', { type: 'endTurn' }));
  const r = ok(act(s, 'brown', { type: 'resign' }));
  assert.equal(r.result?.winner, 'green');
});

test('the move timer on a setup side places the figures automatically', () => {
  const s = carpetCommand.create({ fog: true }, 0, ctx);
  const t = carpetCommand.timeout!(s, 'green', 0, ctx);
  assert.equal(t.units.filter(u => u.side === 'green').length, 8);
  assert.equal(t.placed.green, true);
});

test('the log says only what each side saw', () => {
  const s = scene(true, [['t', 'Trooper', 0, 6]], [['b', 'Trooper', 0, 2]]);
  const fired = ok(act(s, 'green', { type: 'fire', unit: 'green-t', at: { x: 0, y: 2 } }));
  const green = view(fired, 'green').log.join(' ');
  const brown = view(fired, 'brown').log.join(' ');
  assert.match(green, /hit Brown Trooper/);
  assert.doesNotMatch(brown, /health left/, 'brown sees that it was fired at, not the health text');
  assert.match(view(fired, null).log.join(' '), /health left/, 'watchers see the full log');
});

function byId(s: CarpetState, id: string) {
  const u = s.units.find(v => v.id === id);
  if (!u) throw new Error(`no ${id}`);
  return u;
}

test('fog: the offered squares do not change when an unseen enemy stands on the way', () => {
  // The brown Trooper on the sock at (7,4) is out of sight from the Dasher at (4,4) (sock, two squares or more).
  const movesWith = (bx: number, by: number) => {
    const s = scene(true, [['0', 'Dasher', 4, 4]], [['0', 'Trooper', bx, by]]);
    assert.equal(view(s, 'green').units.some(u => u.side === 'brown' && u.mark === 'seen'), false, 'the enemy is unseen');
    return JSON.stringify(view(s, 'green').options['green-0'].moves);
  };
  assert.equal(movesWith(7, 4), movesWith(11, 0), 'an unseen enemy on the path must not show as a gap');
});

test('fog: the other side is not told which hidden figure acted, or which one is active', () => {
  let s = scene(true, [['0', 'Dasher', 4, 4]], [['0', 'Trooper', 11, 0]]);
  s = ok(act(s, 'green', { type: 'move', unit: 'green-0', to: { x: 4, y: 3 } }));
  const brown = view(s, 'brown');
  assert.deepEqual(brown.acted, []);
  assert.equal(brown.active, null);
  assert.deepEqual(view(s, 'green').acted, ['green-0']);
  assert.equal(view(s, 'green').active?.unit, 'green-0');
});

test('malformed actions come back as errors, not exceptions', () => {
  const s = ready();
  const bad: unknown[] = [
    null, 'move', { type: 'move' }, { type: 'move', unit: 'green-0' }, { type: 'move', unit: 'green-0', to: null },
    { type: 'move', unit: 5, to: { x: 1, y: 1 } }, { type: 'fire', unit: 'green-0' },
    { type: 'fire', unit: 'green-0', at: { x: 'a', y: 1 } }, { type: 'heal', unit: 'green-0' }, { type: 'nope' },
  ];
  for (const a of bad) {
    const r = carpetCommand.act(s, 'green', a, 0, ctx);
    assert.ok('error' in r, `should refuse ${JSON.stringify(a)}`);
  }
  const setup = carpetCommand.create({ fog: true }, 0, ctx);
  const badPlace: unknown[] = [{ type: 'place' }, { type: 'place', units: null }, { type: 'place', units: 'x' },
    { type: 'place', units: [null, ...GREEN.slice(1)] }, { type: 'place', units: [{ kind: 'Tank', x: 0, y: 9 }, ...GREEN.slice(1)] }];
  for (const a of badPlace) {
    const r = carpetCommand.act(setup, 'green', a, 0, ctx);
    assert.ok('error' in r, `should refuse ${JSON.stringify(a)}`);
  }
});

test('repeated hits remove a figure: two shots from two Troopers knock out a Trooper (4 health, 2 damage each)', () => {
  const s = scene(false, [['t', 'Trooper', 0, 6], ['u', 'Trooper', 1, 6]], [['b', 'Trooper', 0, 3]]);
  const first = ok(act(s, 'green', { type: 'fire', unit: 'green-t', at: { x: 0, y: 3 } }));
  assert.equal(byId(first, 'brown-b').hp, 2, 'first hit leaves 2 health');
  const second = ok(act(first, 'green', { type: 'fire', unit: 'green-u', at: { x: 0, y: 3 } }));
  assert.equal(byId(second, 'brown-b').hp, 0, 'second hit knocks it out');
  const v = view(second, 'green');
  assert.ok(v.units.some(u => u.id === 'brown-b' && u.mark === 'out'), 'the attacker sees the knock-out');
  assert.equal(second.log.filter(l => l.text.includes('is out')).length, 1, 'one knock-out line');
});
