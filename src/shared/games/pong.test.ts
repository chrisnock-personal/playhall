import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BALL_R, COURT, PADDLE, TICK_MS, pong, type PongState, type PongView } from './pong';

const ctx = { seats: ['amber', 'teal'], random: Math.random };
const start = (now = 1000, pointsTo = 7): PongState =>
  pong.create(pong.parseConfig({ pointsTo }), now, ctx);

function act(s: PongState, seat: string, action: unknown, now = 1000): PongState {
  const r = pong.act(s, seat, action, now, ctx);
  assert.ok('state' in r, `action refused: ${'error' in r ? r.error : ''}`);
  return r.state;
}

function tick(s: PongState, now: number): PongState {
  const t = pong.tick(s, now);
  assert.ok(t, `no tick at ${now}`);
  return t;
}

test('holding a direction moves a paddle; releasing stops it', () => {
  const y = start().players.amber.y;
  let s = act(start(), 'amber', { type: 'move', dir: 'up', on: true });
  s = tick(s, 1100);
  assert.ok(s.players.amber.y < y);
  const moved = s.players.amber.y;
  s = act(s, 'amber', { type: 'move', dir: 'up', on: false }, 1100);
  s = tick(s, 1200);
  assert.equal(s.players.amber.y, moved);
});

test('paddles stay inside the court', () => {
  let s = act(start(), 'teal', { type: 'move', dir: 'down', on: true });
  for (let i = 1; i <= 40; i++) s = tick(s, 1000 + i * TICK_MS);
  assert.equal(s.players.teal.y, COURT.h - PADDLE.h);
});

test('the ball bounces off the top and bottom walls', () => {
  const s = start();
  const top = tick({ ...s, ball: { ...s.ball, y: BALL_R + 0.2, vy: -20 } }, 1100);
  assert.ok(top.ball.vy > 0);
  assert.ok(top.ball.y >= BALL_R);
  const bottom = tick({ ...s, ball: { ...s.ball, y: COURT.h - BALL_R - 0.2, vy: 20 } }, 1100);
  assert.ok(bottom.ball.vy < 0);
  assert.ok(bottom.ball.y <= COURT.h - BALL_R);
});

test('a paddle hit sends the ball back and adds spin from its position', () => {
  const s = start();
  const p = s.players.amber;
  const near = tick({
    ...s,
    ball: { x: PADDLE.inset + PADDLE.w + BALL_R + 1, y: p.y + 2, vx: -38, vy: 0 },
  }, 1100);
  assert.ok(near.ball.vx > 0, 'ball should go back towards teal');
  assert.ok(near.ball.vy < 0, 'hitting above the middle should send it up');
  assert.equal(near.lastScorer, null);
});

test('a missed ball scores for the other player and pauses the serve', () => {
  const s = start();
  const scored = tick({ ...s, ball: { x: BALL_R, y: 30, vx: -38, vy: 0 } }, 1100);
  assert.equal(scored.players.teal.score, 1);
  assert.equal(scored.lastScorer, 'teal');
  assert.equal(scored.ball.x, COURT.w / 2);
  assert.ok(scored.serveTicks > 0);
  const holding = tick(scored, 1200);
  assert.equal(holding.ball.x, COURT.w / 2, 'ball waits during the serve pause');
  assert.ok(holding.serveTicks < scored.serveTicks);
});

test('the first to the target score wins and the clock stops', () => {
  const s = start(1000, 3);
  const almost: PongState = { ...s, players: { ...s.players, amber: { ...s.players.amber, score: 2 } } };
  const won = tick({ ...almost, ball: { x: COURT.w - BALL_R, y: 30, vx: 38, vy: 0 } }, 1100);
  assert.equal(won.result?.winner, 'amber');
  assert.match(won.result?.reason ?? '', /first to 3/);
  assert.equal(pong.nextDeadline(won), null);
  assert.equal(pong.tick(won, 5000), null);
});

test('pause moves the next tick on without charging the players', () => {
  const s = start();
  assert.ok(pong.pause);
  const paused = pong.pause(s, 5000);
  assert.equal(paused.nextTickAt, s.nextTickAt + 5000);
  assert.equal(pong.tick(paused, 4000), null);
});

test('a long gap catches up by at most four ticks', () => {
  const s = start();
  const after = tick(s, 1000 + 10_000);
  assert.ok(after.t - s.t <= 4);
  assert.ok(after.nextTickAt >= 10_000);
});

test('config is clamped and described', () => {
  assert.deepEqual(pong.parseConfig({ pointsTo: 99 }), { pointsTo: 15 });
  assert.deepEqual(pong.parseConfig({ pointsTo: 1 }), { pointsTo: 3 });
  assert.deepEqual(pong.parseConfig(null), { pointsTo: 7 });
  assert.equal(pong.describeConfig({ pointsTo: 5 }), 'First to 5');
});

test('the view hides no position: watchers and players see the same game', () => {
  const s = start();
  const watcher = pong.view(s, 1000, null) as PongView;
  const player = pong.view(s, 1000, 'amber') as PongView;
  assert.deepEqual(watcher.players, player.players);
  assert.deepEqual(watcher.ball, player.ball);
  assert.equal(player.you, 'amber');
  assert.equal(watcher.you, null);
});

test('unknown actions and non-players are refused', () => {
  const s = start();
  assert.ok('error' in pong.act(s, 'amber', { type: 'teleport', x: 50 }, 1000, ctx));
  assert.ok('error' in pong.act(s, 'nobody', { type: 'move', dir: 'up', on: true }, 1000, ctx));
  assert.ok('error' in pong.act(s, 'amber', { type: 'move', dir: 'sideways', on: true }, 1000, ctx));
});
