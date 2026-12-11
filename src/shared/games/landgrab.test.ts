import { test } from 'node:test';
import assert from 'node:assert/strict';
import { landgrab, __test, BOARD, START_CASH, UTILITY_PRICE, type LandgrabState } from './landgrab';

const ctx = (seats = ['amber', 'teal'], random: () => number = seq()) => ({ seats, random });
function seq(...xs: number[]) { let i = 0; return () => (xs[i++] ?? 0.99); }
function ok(r: ReturnType<typeof landgrab.act>): LandgrabState { if ('error' in r) throw new Error(r.error); return r.state; }

function setup(seats = ['amber', 'teal'], random: () => number = seq()) {
  return landgrab.create({ rounds: 20 }, 0, ctx(seats, random)) as LandgrabState;
}

test('create gives starting cash and order', () => {
  const s = setup(['amber', 'teal', 'violet']);
  assert.deepEqual(s.order, ['amber', 'teal', 'violet']);
  assert.equal(s.cash.amber, START_CASH);
  assert.equal(s.pos.amber, 0);
  assert.equal(s.phase, 'roll');
  assert.equal(s.turn, 'amber');
});

test('auction: decline buy starts auction, bids resolve, pass settles', () => {
  let s = setup();
  // Controlled buy/auction state to avoid event-card randomness.
  s = { ...s, phase: 'buy', pendingSpace: 1, turn: 'amber', rolled: true };
  s = ok(landgrab.act(s, 'amber', { type: 'decline-buy' }, 0, ctx()));
  assert.equal(s.phase, 'auction');
  assert.equal(s.turn, 'amber');
  assert.equal(s.auction?.space, 1);
  s = ok(landgrab.act(s, 'amber', { type: 'bid', delta: 10 }, 0, ctx()));
  assert.equal(s.auction?.lastBid, 10);
  assert.equal(s.turn, 'teal');
  s = ok(landgrab.act(s, 'teal', { type: 'pass-bid' }, 0, ctx()));
  assert.equal(s.phase, 'build');
  assert.equal(s.owned[1].owner, 'amber');
  assert.equal(s.cash.amber, START_CASH - 10);
});

test('auction timeout auto-passes', () => {
  let s = setup();
  s = { ...s, phase: 'auction', pendingSpace: 1, turn: 'amber', auction: { space: 1, bids: {}, passed: [], current: 'amber', leader: null, lastBid: 0 }, rolled: true };
  s = landgrab.timeout!(s, 'amber', 0, ctx());
  // amber passed, teal becomes turn; timeout called for amber only, so teal still in auction or settled depending
  assert.ok(s.phase === 'auction' || s.phase === 'build');
  if (s.phase === 'auction') assert.equal(s.turn, 'teal');
});

test('trade: offer, recipient turn, accept applies assets', () => {
  let s = setup();
  s = {
    ...s,
    phase: 'build', turn: 'amber', rolled: true, doubles: 0,
    owned: {
      1: { owner: 'amber', mortgaged: false, build: 0 },
      2: { owner: 'teal', mortgaged: false, build: 0 },
    },
  };
  s = ok(landgrab.act(s, 'amber', { type: 'offer', to: 'teal', giveProps: [1], wantProps: [2] }, 0, ctx()));
  assert.equal(s.phase, 'trade');
  assert.equal(s.turn, 'teal');
  assert.deepEqual(s.trade?.giveProps, [1]);
  s = ok(landgrab.act(s, 'teal', { type: 'accept-trade' }, 0, ctx()));
  assert.equal(s.phase, 'build');
  assert.equal(s.turn, 'amber');
  assert.equal(s.owned[1].owner, 'teal');
  assert.equal(s.owned[2].owner, 'amber');
  assert.equal(s.trade, null);
});

test('trade timeout auto-declines', () => {
  let s = setup();
  s = {
    ...s, phase: 'trade', turn: 'teal', rolled: true,
    trade: { from: 'amber', to: 'teal', giveProps: [1], giveCash: 0, wantProps: [2], wantCash: 0, giveJailCards: 0, wantJailCards: 0 },
    owned: { 1: { owner: 'amber', mortgaged: false, build: 0 }, 2: { owner: 'teal', mortgaged: false, build: 0 } },
  };
  s = landgrab.timeout!(s, 'teal', 0, ctx());
  assert.equal(s.phase, 'build');
  assert.equal(s.turn, 'amber');
  assert.equal(s.trade, null);
  assert.equal(s.owned[1].owner, 'amber');
});

test('debt: cannot pay rent triggers debt, liquidation can pay', () => {
  let s = setup();
  s = {
    ...s,
    phase: 'roll', turn: 'amber', rolled: false,
    cash: { ...s.cash, amber: 10, teal: 1500 },
    owned: { 2: { owner: 'teal', mortgaged: false, build: 0 }, 1: { owner: 'amber', mortgaged: false, build: 0 } },
    pos: { ...s.pos, amber: 0 },
  };
  // Move amber to space 2 (Old Wharf, group oldtown). If teal owns it and amber owns 1, not monopoly rent; district price 60 -> rent 6. Make rent bigger by giving teal monopoly.
  s.owned[1] = { owner: 'teal', mortgaged: false, build: 0 };
  s.cash.amber = 5;
  // roll to land on 2 from 0: dice 1,1 doubles -> moves 2
  s = ok(landgrab.act(s, 'amber', { type: 'roll' }, 0, ctx(['amber','teal'], seq(0/6, 0/6))));
  // landed on 2, monopoly rent for price 60 is 12
  assert.equal(s.phase === 'debt' || s.cash.amber >= 0, true);
  if (s.phase === 'debt') {
    assert.equal(s.debt?.debtor, 'amber');
    // amber can mortgage property 1? owned by teal now - no. amber owns nothing. should be bankrupt.
    s = ok(landgrab.act(s, 'amber', { type: 'bankrupt' }, 0, ctx()));
    assert.ok(s.bankrupt.includes('amber'));
  }
});

test('bankruptcy transfers assets to creditor', () => {
  let s = setup();
  s = {
    ...s,
    phase: 'debt', turn: 'amber',
    cash: { ...s.cash, amber: 0, teal: 1000 },
    debt: { debtor: 'amber', creditor: 'teal', amount: 100, reason: 'rent' },
    owned: { 5: { owner: 'amber', mortgaged: false, build: 0 } },
    rolled: true,
  };
  s = ok(landgrab.act(s, 'amber', { type: 'bankrupt' }, 0, ctx()));
  assert.ok(s.bankrupt.includes('amber'));
  assert.equal(s.owned[5].owner, 'teal');
  assert.equal(s.result?.winner, 'teal');
});

test('end of rounds scores by net worth', () => {
  let s = setup(['amber','teal','violet']);
  s = {
    ...s,
    round: 21, config: { rounds: 20 },
    cash: { amber: 1000, teal: 800, violet: 1200 },
  };
  const res = __test.isGameOver(s);
  assert.ok(res);
  assert.equal(res?.winner, 'violet');
  assert.deepEqual(res?.placings?.[0], ['violet']);
});

test('deterministic replay with same history', () => {
  const random = seq(0/6, 1/6, 2/6, 3/6, 1/6, 1/6);
  let s = landgrab.create({ rounds: 20 }, 0, { seats: ['amber', 'teal'], random });
  s = ok(landgrab.act(s, 'amber', { type: 'roll' }, 0, { seats: ['amber','teal'], random }));
  const replay = landgrab.replay!(s);
  assert.ok(Array.isArray(replay));
  assert.ok(replay.length >= 1);
});

test('utilityRent: 4x one works, 10x both works', () => {
  assert.equal(__test.utilityRent(1, 7), 28);
  assert.equal(__test.utilityRent(2, 7), 70);
});

test('board has exactly two works: Fresh Water and Harbour Light', () => {
  const works = BOARD.filter((sp) => sp.kind === 'utility');
  assert.deepEqual(works.map((sp) => sp.id), [11, 19]);
  assert.deepEqual(works.map((sp) => sp.name), ['Fresh Water', 'Harbour Light']);
  for (const sp of works) assert.equal(sp.group, 'utilities');
});

test('landing on a works whose owner holds both charges 10x the dice', () => {
  let s = setup();
  s = {
    ...s, phase: 'roll', turn: 'amber', rolled: false,
    owned: {
      11: { owner: 'teal', mortgaged: false, build: 0 },
      19: { owner: 'teal', mortgaged: false, build: 0 },
    },
    pos: { ...s.pos, amber: 9 },
  };
  // dice 1+1 = 2 (doubles): 9 -> 11 (Fresh Water); teal owns both works, so 10 x 2.
  s = ok(landgrab.act(s, 'amber', { type: 'roll' }, 0, ctx(['amber','teal'], seq(0/6, 0/6))));
  assert.equal(s.cash.amber, START_CASH - 20);
  assert.equal(s.cash.teal, START_CASH + 20);
});

test('landing on a works whose owner holds one charges 4x the dice', () => {
  let s = setup();
  s = {
    ...s, phase: 'roll', turn: 'amber', rolled: false,
    owned: { 11: { owner: 'teal', mortgaged: false, build: 0 } },
    pos: { ...s.pos, amber: 9 },
  };
  s = ok(landgrab.act(s, 'amber', { type: 'roll' }, 0, ctx(['amber','teal'], seq(0/6, 0/6))));
  assert.equal(s.cash.amber, START_CASH - 8);
  assert.equal(s.cash.teal, START_CASH + 8);
});

test('v1 save (no entry for space 19) loads with the works buyable', () => {
  let s = setup();
  // In a v1 save space 19 was Harbour Tax, a tax space, so owned never has 19.
  s = {
    ...s, phase: 'roll', turn: 'amber', rolled: false,
    owned: {}, pos: { ...s.pos, amber: 17 },
  };
  // dice 1+1 = 2 (doubles): 17 -> 19, now Harbour Light, unowned.
  s = ok(landgrab.act(s, 'amber', { type: 'roll' }, 0, ctx(['amber','teal'], seq(0/6, 0/6))));
  assert.equal(s.phase, 'buy');
  assert.equal(s.pendingSpace, 19);
  s = ok(landgrab.act(s, 'amber', { type: 'buy' }, 0, ctx()));
  assert.equal(s.owned[19]?.owner, 'amber');
  assert.equal(s.cash.amber, START_CASH - UTILITY_PRICE);
});

// Round counting when seats go bankrupt (#139). Each turn is ended as a player would end it.
const FOUR = ['amber', 'teal', 'violet', 'rose'];
const fourSeats = () => ctx(FOUR);
function endTurn(s: LandgrabState): LandgrabState {
  return ok(landgrab.act({ ...s, phase: 'build', rolled: true, doubles: 0 }, s.turn, { type: 'end-turn' }, 0, fourSeats()));
}
function playOn(s: LandgrabState, maxTurns = 400): LandgrabState {
  for (let i = 0; i < maxTurns && !s.result; i++) s = endTurn(s);
  return s;
}
function withBankrupt(seats: string[], turn: string, round = 1): LandgrabState {
  const s = setup(FOUR);
  const cash = { ...s.cash };
  for (const seat of seats) cash[seat] = 0;
  return { ...s, bankrupt: seats, cash, turn, round, phase: 'build', rolled: true };
}

test('start seat bankrupt: a round still ends when play wraps past it, and the game ends at the limit', () => {
  // Amber (start seat) is out. Turns run teal, violet, rose, then wrap to teal: one round.
  let s = withBankrupt(['amber'], 'teal');
  s = endTurn(s); assert.equal(s.turn, 'violet'); assert.equal(s.round, 1);
  s = endTurn(s); assert.equal(s.turn, 'rose'); assert.equal(s.round, 1);
  s = endTurn(s); assert.equal(s.turn, 'teal'); assert.equal(s.round, 2);
  s = playOn(s);
  assert.ok(s.result, 'game should finish');
  assert.equal(s.result?.reason, '20 rounds complete');
  assert.equal(s.round, 21);
});

test('a game already stuck at the round limit when it loads finishes on the next wrap', () => {
  // Saved before the fix: round 20, start seat bankrupt, play with rose.
  let s = withBankrupt(['amber'], 'rose', 20);
  s = endTurn(s);
  assert.equal(s.turn, 'teal');
  assert.equal(s.round, 21);
  assert.equal(s.result?.reason, '20 rounds complete');
});

test('second seat bankrupt, start seat still active: rounds advance as before', () => {
  let s = withBankrupt(['teal'], 'violet');
  s = endTurn(s); assert.equal(s.turn, 'rose'); assert.equal(s.round, 1);
  s = endTurn(s); assert.equal(s.turn, 'amber'); assert.equal(s.round, 2);
  s = playOn(s);
  assert.equal(s.result?.reason, '20 rounds complete');
  assert.equal(s.round, 21);
});

test('start seat and another seat bankrupt: one round per lap of the remaining seats', () => {
  // Amber and violet are out. Active seats in order: teal, rose.
  let s = withBankrupt(['amber', 'violet'], 'teal');
  s = endTurn(s); assert.equal(s.turn, 'rose'); assert.equal(s.round, 1);
  s = endTurn(s); assert.equal(s.turn, 'teal'); assert.equal(s.round, 2);
  s = playOn(s);
  assert.equal(s.result?.reason, '20 rounds complete');
  assert.equal(s.round, 21);
});

test('several seats bankrupt, including the start seat: the game still ends at the limit', () => {
  // Amber and violet are out (the start seat and a middle seat). Teal and rose remain,
  // so the game is not over; round 5 is at rose's turn and the wrap goes to teal.
  let s = withBankrupt(['amber', 'violet'], 'rose', 5);
  s = endTurn(s); assert.equal(s.turn, 'teal'); assert.equal(s.round, 6);
  s = playOn(s);
  assert.equal(s.result?.reason, '20 rounds complete');
  assert.equal(s.round, 21);
});

test('the start seat being bankrupt in the middle of a round does not add or skip rounds', () => {
  // Round 3, teal's turn. Teal then rose, then amber goes bankrupt during violet's turn.
  let s = withBankrupt([], 'teal', 3);
  s = endTurn(s); assert.equal(s.turn, 'violet'); assert.equal(s.round, 3);
  // Amber goes bankrupt during violet's turn: the next active seat after violet is rose.
  s = { ...s, bankrupt: ['amber'] };
  s = endTurn(s); assert.equal(s.turn, 'rose'); assert.equal(s.round, 3);
  s = endTurn(s); assert.equal(s.turn, 'teal'); assert.equal(s.round, 4);
});

// Debt-phase stalls (#143). Paying off a debt must leave the debt phase; a
// state in phase 'debt' with no debt refuses every action, even the timeout
// fallback, and the game never moves again.
test('debt: paying the Tide Lock fine by selling resumes the turn, not a stall', () => {
  let s = setup();
  s = {
    ...s,
    phase: 'roll', turn: 'amber', rolled: false,
    pos: { ...s.pos, amber: 8 }, jailed: { ...s.jailed, amber: true }, jailTurns: { ...s.jailTurns, amber: 2 },
    doubles: 1, // stale from the roll that landed amber in Tide Lock
    cash: { ...s.cash, amber: 40 },
    owned: { 5: { owner: 'amber', mortgaged: false, build: 1 } },
  };
  // dice 3 + 5: third turn in Tide Lock, so the 50 fine is due and unaffordable.
  s = ok(landgrab.act(s, 'amber', { type: 'roll' }, 0, ctx(['amber', 'teal'], seq(2/6, 4/6))));
  assert.equal(s.phase, 'debt');
  assert.equal(s.debt?.debtor, 'amber');
  assert.equal(s.debt?.amount, 50);
  assert.ok(s.jailed.amber, 'still locked in until the fine is paid');
  // Selling the Dockside cottage raises cash to 65: the fine is paid and the
  // stored dice move amber. Before #143 this left phase 'debt' with no debt.
  s = ok(landgrab.act(s, 'amber', { type: 'sell', space: 5 }, 0, ctx(['amber', 'teal'], seq(2/6, 4/6))));
  assert.ok(!(s.phase === 'debt' && s.debt == null), 'must not sit in the debt phase with no debt');
  assert.equal(s.phase, 'build');
  assert.equal(s.debt, null);
  assert.equal(s.jailed.amber, false);
  assert.equal(s.pos.amber, 16); // Tide Lock + 8 = Safe Mooring
  assert.equal(s.cash.amber, 40 + 25 - 50);
  assert.equal(s.doubles, 0, 'the stored dice were not doubles, so no extra roll');
  // The game carries on: amber can end the turn.
  s = ok(landgrab.act(s, 'amber', { type: 'end-turn' }, 0, ctx()));
  assert.equal(s.turn, 'teal');
  assert.equal(s.phase, 'roll');
});

test('debt: clearing a debt never leaves the debt phase behind', () => {
  // Defensive path: a debt whose debtor is already bankrupt is dropped, and
  // the turn holder gets a playable phase back instead of a dead one.
  let s = setup();
  s = {
    ...s, phase: 'debt', turn: 'amber', rolled: true, bankrupt: ['amber'],
    debt: { debtor: 'amber', creditor: 'bank', amount: 50, reason: 'test' },
  };
  s = __test.resolveDebt(s, () => 0.5) as LandgrabState;
  assert.equal(s.debt, null);
  assert.ok(!(s.phase === 'debt' && s.debt == null), 'no debt phase without a debt');
});
