import { test } from 'node:test';
import assert from 'node:assert/strict';
import { craps as g, settle, cantBet, type CrapsState } from './craps';

const ok = (r: ReturnType<typeof g.act>): CrapsState => { if ('error' in r) throw new Error(r.error); return r.state; };
const z = { pass: 0, dontpass: 0, odds: 0, field: 0 };
/** Only the bets with chips on them. */
const on = (b: Record<string, number>) => Object.fromEntries(Object.entries(b).filter(([, v]) => v));
const clean = (r: { back: number; bets: Record<string, number> }) => ({ back: r.back, bets: on(r.bets) });

test('the come-out roll: naturals, craps and the point', () => {
  assert.deepEqual(clean(settle({ ...z, pass: 10, dontpass: 10 }, null, 7)), { back: 20, bets: on(z) });
  assert.deepEqual(clean(settle({ ...z, pass: 10, dontpass: 10 }, null, 3)), { back: 20, bets: on(z) });
  assert.deepEqual(clean(settle({ ...z, pass: 10, dontpass: 10 }, null, 12)), { back: 10, bets: on(z) }, 'don’t pass pushes on 12');
  assert.deepEqual(clean(settle({ ...z, pass: 10 }, null, 6)), { back: 0, bets: on({ ...z, pass: 10 }) }, 'the point is set; the bet stays');
});

test('after the point: made pays pass and true odds; seven out pays don’t pass', () => {
  assert.deepEqual(clean(settle({ ...z, pass: 10, odds: 20 }, 4, 4)), { back: 20 + 20 + 40, bets: on(z) }, '2 to 1 on 4');
  assert.deepEqual(clean(settle({ ...z, pass: 10, odds: 10 }, 5, 5)), { back: 20 + 10 + 15, bets: on(z) }, '3 to 2 on 5');
  assert.deepEqual(clean(settle({ ...z, pass: 10, odds: 10 }, 6, 6)), { back: 20 + 10 + 12, bets: on(z) }, '6 to 5 on 6');
  assert.deepEqual(clean(settle({ ...z, pass: 10, odds: 20, dontpass: 10 }, 6, 7)), { back: 20, bets: on(z) });
  assert.deepEqual(clean(settle({ ...z, pass: 10 }, 6, 9)), { back: 0, bets: on({ ...z, pass: 10 }) });
});

test('the field: one roll, 2 and 12 double', () => {
  assert.equal(settle({ ...z, field: 10 }, null, 12).back, 30);
  assert.equal(settle({ ...z, field: 10 }, 8, 9).back, 20);
  assert.equal(settle({ ...z, field: 10 }, 8, 6).back, 0);
});

test('what can be bet when', () => {
  const s = { point: null, bets: { amber: z }, chips: { amber: 100 } };
  assert.match(cantBet(s, 'amber', 'odds', 10) ?? '', /once there’s a point/);
  assert.match(cantBet({ ...s, point: 6 }, 'amber', 'pass', 10) ?? '', /before the come-out/);
  assert.match(cantBet({ ...s, point: 6 }, 'amber', 'odds', 10) ?? '', /behind a pass/);
  assert.match(cantBet({ ...s, point: 6, bets: { amber: { ...z, pass: 10 } } }, 'amber', 'odds', 25) ?? '', /twice/);
  assert.equal(cantBet({ ...s, point: 6, bets: { amber: { ...z, pass: 10 } } }, 'amber', 'odds', 20), null);
});

test('a roll when everyone is done; a seven out passes the dice; Clear only takes back this roll’s bets', () => {
  // random 0.99 → two sixes (12): craps on the come-out.
  const ctx = { seats: ['amber', 'teal'], random: () => 0.99 };
  let s = g.create(g.defaultConfig, 0, ctx);
  s = ok(g.act(s, 'amber', { type: 'bet', bet: 'pass', amount: 50 }, 0, ctx));
  s = ok(g.act(s, 'amber', { type: 'clear' }, 0, ctx));
  assert.equal(s.chips.amber, 1000);
  s = ok(g.act(s, 'amber', { type: 'bet', bet: 'dontpass', amount: 50 }, 0, ctx));
  s = ok(g.act(s, 'amber', { type: 'done' }, 0, ctx));
  s = ok(g.act(s, 'teal', { type: 'done' }, 0, ctx));
  assert.deepEqual(s.last?.dice, [6, 6]);
  assert.equal(s.chips.amber, 1000, 'a push on 12');
  const seven = { ...s, point: 6, bets: { amber: { ...z, pass: 10 }, teal: z }, chips: { amber: 990, teal: 1000 } };
  const r = ok(g.act(ok(g.act(seven, 'amber', { type: 'done' }, 0, { ...ctx, random: (() => { let k = 0; return () => [0.0, 0.99][k++ % 2]; })() })), 'teal', { type: 'done' }, 0, { ...ctx, random: (() => { let k = 0; return () => [0.0, 0.99][k++ % 2]; })() }));
  assert.equal(r.last?.dice[0]! + r.last?.dice[1]!, 7);
  assert.equal(r.shooter, 1);
  assert.equal(r.point, null);
});

test('come bets travel to their number; place bets pay and stay up, and are off on the come-out', () => {
  const z = { pass: 0, dontpass: 0, odds: 0, field: 0, come: 0, dontcome: 0 };
  // A come bet on a 6 moves to 6; a 6 then pays it.
  const moved = settle({ ...z, come: 10 }, 8, 6);
  assert.equal(moved.back, 0);
  assert.equal(moved.bets.cp6, 10);
  assert.equal(settle(moved.bets, 8, 6).back, 20);
  assert.equal(settle(moved.bets, 8, 7).back, 0, 'a 7 takes it');
  assert.equal(settle({ ...z, come: 10 }, 8, 11).back, 20, 'a come bet wins on 11 straight away');
  assert.equal(settle({ ...z, dontcome: 10 }, 8, 12).back, 10, 'don’t come pushes on 12');
  // Place 6: 7 to 6, the bet stays; off on the come-out.
  const p6 = settle({ ...z, place6: 12 }, 5, 6);
  assert.equal(p6.back, 14);
  assert.equal(p6.bets.place6, 12);
  assert.equal(settle({ ...z, place6: 12 }, null, 6).back, 0);
  assert.equal(settle({ ...z, place6: 12 }, null, 7).bets.place6, 12, 'off on the come-out: a 7 doesn’t take it');
  assert.equal(settle({ ...z, place6: 12 }, 5, 7).bets.place6, 0);
});

test('come odds pay at true odds on their number and lose on a 7', () => {
  const on6 = { ...z, cp6: 10, odds6: 20 };
  assert.deepEqual(clean(settle(on6, 8, 6)), { back: 20 + 20 + 24, bets: on(z) }, '6 to 5 on 6');
  assert.deepEqual(clean(settle(on6, 8, 7)), { back: 0, bets: on(z) }, 'a 7 takes the come bet and its odds');
  const pending = settle(on6, 8, 9);
  assert.equal(pending.back, 0, 'another number leaves both bets up');
  assert.equal(pending.bets.cp6, 10);
  assert.equal(pending.bets.odds6, 20);
  assert.equal(settle({ ...z, cp4: 10, odds4: 20 }, 8, 4).back, 20 + 20 + 40, '2 to 1 on 4');
  assert.equal(settle({ ...z, cp5: 10, odds5: 20 }, 8, 5).back, 20 + 20 + 30, '3 to 2 on 5');
});

test('don’t-pass odds lay the odds: they win on a seven out, lose when the point is made', () => {
  const on4 = { ...z, dontpass: 10, dontodds: 20 };
  assert.deepEqual(clean(settle(on4, 4, 7)), { back: 20 + 20 + 10, bets: on(z) }, 'lay 2 to win 1 on 4');
  assert.equal(settle({ ...z, dontpass: 10, dontodds: 30 }, 6, 7).back, 20 + 30 + 25, 'lay 6 to win 5 on 6');
  assert.equal(settle({ ...z, dontpass: 10, dontodds: 30 }, 5, 7).back, 20 + 30 + 20, 'lay 3 to win 2 on 5');
  assert.deepEqual(clean(settle(on4, 4, 4)), { back: 0, bets: on(z) }, 'the point wins, don’t pass and its odds lose');
  const pending = settle(on4, 4, 9);
  assert.equal(pending.back, 0, 'another number leaves the odds up');
  assert.equal(pending.bets.dontodds, 20);
});

test('don’t-come odds lay the odds: they win on a 7, lose when their number comes again', () => {
  const on10 = { ...z, dcp10: 10, dontodds10: 20 };
  assert.deepEqual(clean(settle(on10, 6, 7)), { back: 20 + 20 + 10, bets: on(z) }, 'lay 2 to win 1 on 10');
  assert.equal(settle({ ...z, dcp6: 10, dontodds6: 30 }, 8, 7).back, 20 + 30 + 25, 'lay 6 to win 5 on 6');
  assert.deepEqual(clean(settle(on10, 6, 10)), { back: 0, bets: on(z) }, 'the don’t-come number wins, its odds lose');
  const pending = settle(on10, 6, 5);
  assert.equal(pending.back, 0, 'another number leaves the odds up');
  assert.equal(pending.bets.dontodds10, 20);
  // On the same 7, don't-pass odds and don't-come odds both win; come odds lose.
  const mixed = { ...z, pass: 10, odds: 20, dontpass: 10, dontodds: 20, cp6: 10, odds6: 20, dcp4: 10, dontodds4: 20 };
  assert.deepEqual(clean(settle(mixed, 4, 7)), { back: 20 + 30 + 20 + 30, bets: on(z) });
});

test('odds are allowed only behind a bet on their number, and never past twice that bet', () => {
  const s = {
    point: 8,
    bets: { amber: { ...z, pass: 10, dontpass: 10, cp6: 10, dcp10: 10 } },
    chips: { amber: 100 },
  };
  // The old pass odds keep working, alongside odds on each new kind of bet.
  assert.equal(cantBet(s, 'amber', 'odds', 20), null);
  assert.equal(cantBet(s, 'amber', 'odds6', 20), null);
  assert.equal(cantBet(s, 'amber', 'dontodds', 20), null);
  assert.equal(cantBet(s, 'amber', 'dontodds10', 20), null);
  // No flat bet on that number, too much odds, or no point set: all refused.
  assert.match(cantBet({ ...s, bets: { amber: { ...z, pass: 10 } } }, 'amber', 'odds6', 10) ?? '', /behind a come/);
  assert.match(cantBet(s, 'amber', 'odds4', 10) ?? '', /behind a come/);
  assert.match(cantBet(s, 'amber', 'dontodds4', 10) ?? '', /behind a don’t come/);
  assert.match(cantBet({ ...s, bets: { amber: { ...z, cp6: 10 } } }, 'amber', 'dontodds', 10) ?? '', /behind a don’t pass/);
  assert.match(cantBet(s, 'amber', 'odds6', 21) ?? '', /twice/);
  assert.match(cantBet(s, 'amber', 'dontodds', 21) ?? '', /twice/);
  assert.match(cantBet(s, 'amber', 'dontodds10', 21) ?? '', /twice/);
  assert.match(cantBet({ ...s, point: null }, 'amber', 'odds6', 10) ?? '', /once there’s a point/);
  assert.match(cantBet({ ...s, point: null }, 'amber', 'dontodds', 10) ?? '', /once there’s a point/);
});

test('odds behind come and don’t bets can be placed and settled through game actions', () => {
  // random 0.4 gives 3 + 3 = 6: the come bet on 6 wins, the point is made.
  const ctx = { seats: ['amber'], random: () => 0.4 };
  const fresh = g.create(g.defaultConfig, 0, ctx);
  const setup: CrapsState = {
    ...fresh, point: 6, chips: { ...fresh.chips, amber: 970 },
    bets: { ...fresh.bets, amber: { ...z, cp6: 10, dcp10: 10, dontpass: 10 } },
  };
  let s = ok(g.act(setup, 'amber', { type: 'bet', bet: 'odds6', amount: 20 }, 0, ctx));
  s = ok(g.act(s, 'amber', { type: 'bet', bet: 'dontodds', amount: 20 }, 0, ctx));
  s = ok(g.act(s, 'amber', { type: 'bet', bet: 'dontodds10', amount: 20 }, 0, ctx));
  assert.equal(s.chips.amber, 910);
  const refused = g.act(setup, 'amber', { type: 'bet', bet: 'odds6', amount: 30 }, 0, ctx);
  assert.ok('error' in refused, 'an over-limit odds bet is refused by act too');
  s = ok(g.act(s, 'amber', { type: 'done' }, 0, ctx));
  assert.equal(s.chips.amber, 974, 'only the come bet and its odds win');
  assert.equal(s.last?.net.amber, 4, 'the other don’t-come bet and its odds stay up');
  assert.equal(s.bets.amber.dcp10, 10);
  assert.equal(s.bets.amber.dontodds10, 20);
});
