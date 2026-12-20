// Difficulty levels for the strategic games (#106): every level must produce
// legal moves all game, gentle may wander, and strong removes random tie-breaks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOTS, BOT_LEVELS, LEVELLED, REALTIME_BOT_GAMES } from '../bots';
import { GAMES } from '../games';
import { chineseCheckersBot } from './board.bots';
import { seaBot } from './card.bots';
import type { SeaView } from './seabattle';
import type { CheckersView as StarView } from './chinesecheckers';

function seeded(seed: number) {
  return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
}

test('every levelled game covers the three difficulty levels', () => {
  for (const id of ['poker', 'hearts', 'spades', 'ginrummy', 'bridge', 'realmduel', 'realmbattle', 'seabattle', 'chinesecheckers']) {
    assert.ok(LEVELLED.includes(id), `${id} is levelled`);
  }
});

// Turn-based games only: a real-time game (Pong) has held controls and its own
// whole-game bot tests in pong.bot.test.ts.
for (const id of LEVELLED.filter((g) => !REALTIME_BOT_GAMES.includes(g))) for (const level of BOT_LEVELS) {
  test(`${id}: a ${level} bot plays a whole game with every move legal`, () => {
    const game = GAMES[id];
    const random = seeded(13 + id.length * 7 + BOT_LEVELS.indexOf(level) * 31);
    const ctx = { seats: game.seats.slice(0, game.minPlayers ?? game.seats.length).map((s) => s.id), random };
    let s = game.create(game.defaultConfig, 0, ctx);
    const cap = id === 'chess' ? 12 : 20000; // a chess search only gets a few moves
    let moves = 0;
    for (; moves < cap && !game.result(s); moves++) {
      const waiting = (game.waitingFor ?? game.turn)!.call(game, s);
      const due = game.nextDeadline(s);
      if (!waiting.length && due !== null) { s = game.tick(s, due) ?? s; continue; }
      assert.ok(waiting.length, `${id}: nobody to move`);
      const seat = waiting[0];
      const action = BOTS[id](game.view(s, 0, seat), seat, random, undefined, level);
      assert.notEqual(action, null, `${id}: the ${level} bot for ${seat} had nothing to do`);
      const r = game.act(s, seat, action, 0, ctx);
      assert.ok(!('error' in r), `${id}: ${seat}'s ${JSON.stringify(action)} was refused: ${'error' in r ? r.error : ''}`);
      s = (r as { state: typeof s }).state;
    }
    if (id !== 'chess') assert.ok(game.result(s), `${id} with a ${level} bot never ended (${moves} moves)`);
  });
}

test('a gentle Sea Battle bot can fire off the search pattern; a strong one keeps to it', () => {
  const game = GAMES.seabattle;
  const state = { ...game.create({}, 0, { seats: ['amber', 'teal'], random: seeded(5) }), phase: 'firing' };
  const view = game.view(state, 0, 'amber') as SeaView;
  let calls = 0;
  // First random triggers the gentle slip, the second picks a square from all cells.
  const gentleRandom = () => (calls++ === 0 ? 0 : 0.5);
  const gentle = seaBot(view, 'amber', gentleRandom, undefined, 'gentle') as { cell: number };
  const strong = seaBot(view, 'amber', () => 0, undefined, 'strong') as { cell: number };
  assert.equal((Math.floor(gentle.cell / 10) + gentle.cell % 10) % 2, 1, 'the gentle shot is off the checkerboard');
  assert.equal((Math.floor(strong.cell / 10) + strong.cell % 10) % 2, 0, 'the strong shot is on it');
});

test('a strong Chinese Checkers bot ignores the random tie-break', () => {
  const game = GAMES.chinesecheckers;
  const state = game.create(game.defaultConfig, 0, { seats: ['amber', 'teal'], random: seeded(3) });
  const view = game.view(state, 0, 'amber') as StarView;
  const one = chineseCheckersBot(view, 'amber', () => 0.1, undefined, 'strong');
  const two = chineseCheckersBot(view, 'amber', () => 0.9, undefined, 'strong');
  assert.deepEqual(one, two, 'strong plays the same forward move every time');
  const gentle = chineseCheckersBot(view, 'amber', () => 0, undefined, 'gentle') as { from: string; to: string };
  assert.ok(view.options[gentle.from].includes(gentle.to), 'the gentle move is on the board');
});

test('a gentle Landgrab bot never slips into buying what it can’t afford', () => {
  const game = GAMES.landgrab;
  const created = game.create(game.defaultConfig, 0, { seats: ['amber', 'teal'], random: seeded(3) }) as object;
  const buying = (cash: number) => ({ ...created, turn: 'amber', phase: 'buy', pendingSpace: 1, cash: { amber: cash, teal: 1500 } });
  // random() = 0 always slips.
  const move = (cash: number) => BOTS.landgrab(game.view(buying(cash), 0, 'amber'), 'amber', () => 0, undefined, 'gentle');
  assert.deepEqual(move(0), { type: 'decline-buy' });
  assert.deepEqual(move(1500), { type: 'decline-buy' }, 'it slips by declining a good buy');
  assert.deepEqual(move(100), { type: 'buy' }, 'and by buying when it should keep its reserve');
});
