// Pong bots (#105): from the seat's own view they chase the ball, stop when
// lined up, and play well enough to win; gentle bots are easier than strong.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pongBot, interceptY } from './pong.bot';
import { COURT, PADDLE, TICK_MS, pong, type PongState, type PongView } from './pong';
import type { BotLevel } from '../bots';

const ctx = { seats: ['amber', 'teal'], random: Math.random };
const start = (): PongState => pong.create(pong.parseConfig({ pointsTo: 7 }), 1000, ctx);
const view = (s: PongState, seat: string): PongView => pong.view(s, 1000, seat) as PongView;

function apply(s: PongState, seat: string, action: unknown): PongState {
  const r = pong.act(s, seat, action, 1000, ctx);
  assert.ok('state' in r, `refused: ${'error' in r ? r.error : ''}`);
  return r.state;
}

/** Apply at most two actions per seat per tick (stop, then start the other way). */
function drive(s: PongState, seat: string, level: BotLevel): PongState {
  for (let i = 0; i < 2; i++) {
    const action = pongBot(view(s, seat), seat, Math.random, undefined, level);
    if (action === null) return s;
    const next = apply(s, seat, action);
    if (next === s) return s;
    s = next;
  }
  return s;
}

test('the bot chases the ball and stops holding when lined up with it', () => {
  let s = start();
  // The ball is heading for teal's upper half; teal starts in the middle.
  s = { ...s, ball: { ...s.ball, x: 60, y: 8, vx: 38, vy: 10 } };
  const first = pongBot(view(s, 'teal'), 'teal', Math.random, undefined, 'strong');
  assert.deepEqual(first, { type: 'move', dir: 'up', on: true });
  s = apply(s, 'teal', first);
  assert.equal(pongBot(view(s, 'teal'), 'teal', Math.random, undefined, 'strong'), null, 'already holding up');

  const lined = { ...s, players: { ...s.players, teal: { ...s.players.teal, y: 8 - PADDLE.h / 2 } } };
  assert.deepEqual(pongBot(view(lined, 'teal'), 'teal', Math.random, undefined, 'strong'), { type: 'move', dir: 'up', on: false });
});

test('during the serve pause the bot returns to the middle', () => {
  const s = { ...start(), serveTicks: 8, players: { ...start().players, teal: { ...start().players.teal, y: 0 } } };
  assert.deepEqual(pongBot(view(s, 'teal'), 'teal', Math.random, undefined, 'fair'), { type: 'move', dir: 'down', on: true });
  assert.equal(interceptY({ ...s.ball, vx: -38 }, 'teal', s.order, 0), COURT.h / 2, 'a ball going away needs no chase');
});

test('a strong bot beats a player who never moves', () => {
  let s = start();
  let now = 1000;
  for (let tick = 0; tick < 20_000 && !s.result; tick++) {
    s = drive(s, 'teal', 'strong');
    now += TICK_MS;
    s = pong.tick(s, now)!;
  }
  assert.equal(s.result?.winner, 'teal', 'the bot won');
  assert.equal(s.players.amber.score, 0, 'the idle player never scored');
});

test('gentle bots are easier than strong ones', () => {
  const play = (level: BotLevel) => {
    let s = start();
    let now = 1000;
    for (let tick = 0; tick < 20_000 && !s.result; tick++) {
      s = drive(s, 'teal', level);
      now += TICK_MS;
      s = pong.tick(s, now)!;
    }
    return s;
  };
  const strong = play('strong');
  const gentle = play('gentle');
  assert.ok(gentle.players.amber.score > strong.players.amber.score,
    `gentle conceded ${gentle.players.amber.score}, strong conceded ${strong.players.amber.score}`);
});

test('level and seat are respected, and finished games need no move', () => {
  const s = start();
  const done = { ...s, result: { winner: 'teal', placings: [['teal'], ['amber']] as string[][], reason: 'test' } } as PongState;
  assert.equal(pongBot(view(done, 'teal'), 'teal', Math.random), null);
  assert.equal(pongBot(view(s, 'teal'), 'nobody', Math.random), null, 'no action for a seat that is not playing');
});
