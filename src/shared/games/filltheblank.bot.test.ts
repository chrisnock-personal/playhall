// Fill the Blank bots (#104): a card is played from the seat's own hand, the
// judge picks from anonymous answers, and a whole game of bots finishes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillBlankBot, fit } from './filltheblank.bot';
import { fillTheBlank, type FillBlankState, type FillBlankView } from './filltheblank';

const ctx = { seats: ['amber', 'teal', 'violet', 'rose'], random: Math.random, names: { amber: 'Sam', teal: 'Alex', violet: 'Vic', rose: 'Priya' } };
const start = (): FillBlankState => fillTheBlank.create(fillTheBlank.parseConfig({ players: 4 }), 0, ctx) as FillBlankState;
const view = (s: FillBlankState, seat: string) => fillTheBlank.view(s, 0, seat) as FillBlankView;
const act = (s: FillBlankState, seat: string, action: unknown): FillBlankState => {
  const r = fillTheBlank.act(s, seat, action, 0, ctx);
  assert.ok('state' in r, `refused: ${'error' in r ? r.error : ''}`);
  return r.state;
};

test('the bot plays a card from its own hand when it is its turn', () => {
  const s = start();
  const v = view(s, 'teal');
  const action = fillBlankBot(v, 'teal', () => 0.1) as { type: string; card: number };
  assert.equal(action.type, 'play');
  assert.ok(Number.isInteger(action.card) && action.card >= 0 && action.card < v.hand!.length);
  const next = act(s, 'teal', action);
  assert.equal(next.plays[0].text, v.hand![action.card]);
  assert.equal(next.plays[0].by, 'teal');
  assert.equal(next.hands.teal.length, 5, 'the card is replaced');
});

test('the bot waits when it is the judge or has already played', () => {
  const s = start();
  assert.equal(fillBlankBot(view(s, 'amber'), 'amber', Math.random), null, 'the judge does not play');
  const after = act(act(s, 'teal', { type: 'play', card: 0 }), 'violet', { type: 'play', card: 0 });
  assert.equal(fillBlankBot(view(after, 'teal'), 'teal', Math.random), null, 'already played');
});

test('the judge picks a card from the anonymous read-out, never its own', () => {
  const s = start();
  const mine = s.hands.amber[0];
  let judged: FillBlankState = {
    ...s, phase: 'judge', plays: [
      { by: 'teal', text: mine },
      { by: 'violet', text: 'a rubber chicken' },
      { by: 'rose', text: 'a small hat' },
    ],
  };
  judged = act(judged, 'amber', fillBlankBot(view(judged, 'amber'), 'amber', () => 0.2));
  assert.equal(judged.points.teal + judged.points.violet + judged.points.rose, 1);
  const winner = ['teal', 'violet', 'rose'].find((p) => judged.points[p] === 1);
  assert.notEqual(winner, 'amber', 'the judge did not vote for itself');
  assert.equal(judged.plays.length, 0, 'the next round started');
});

test('shared words make a card a better fit', () => {
  assert.ok(fit('The secret ingredient in Grandma’s ___ is love.', 'a singing potato with love')
    > fit('The secret ingredient in Grandma’s ___ is love.', 'a broken clock'));
});

test('bot-only Fill the Blank plays to the end and every move is accepted', () => {
  const random = (() => { let seed = 99; return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; })();
  const local = { ...ctx, random };
  let s = fillTheBlank.create(fillTheBlank.parseConfig({ players: 3 }), 0, local) as FillBlankState;
  for (let i = 0; i < 200 && !s.result; i++) {
    const due = fillTheBlank.turn!(s)[0];
    const action = fillBlankBot(fillTheBlank.view(s, 0, due), due, random);
    assert.ok(action, `no action for ${due} in ${s.phase}`);
    s = act(s, due, action);
  }
  assert.ok(s.result, 'the game finished');
  assert.equal(Object.values(s.points).reduce((a, b) => a + b, 0), s.rounds, 'one point per round');
});
