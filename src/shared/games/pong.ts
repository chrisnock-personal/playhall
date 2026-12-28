// Paddle Duel (id pong; called Pong until #215): the first built-in real-time game. The server owns the ball and runs a
// fixed tick; players only hold a direction. Because the game module is pure,
// the room can stream each tick to players and delayed watchers like any other
// game, and no browser can set the ball's position.

import type { GameContext, GameModule, GameResult, SeatId } from '../game';

/** Court coordinates, in arbitrary units (the client scales them to its box). */
export const COURT = { w: 100, h: 60 };
export const PADDLE = { w: 2, h: 14, inset: 4 };
export const BALL_R = 1.5;
/** 10 Hz: the room saves and broadcasts every tick, so a faster tick would
 *  write to the database ten-plus times a second per room. */
export const TICK_MS = 100;
const PADDLE_SPEED = 42;
const BALL_SPEED = 38;
const SERVE_TICKS = 8;
/** Bound catch-up after a pause or a slow tick, so a hidden tab doesn't
 *  fast-forward through a whole game in one pass. */
const MAX_STEPS = 4;

export interface PongConfig { pointsTo: number }

export interface PongPlayerState {
  y: number;
  up: boolean;
  down: boolean;
  score: number;
}

export interface PongBall { x: number; y: number; vx: number; vy: number }

export interface PongState {
  /** Number of ticks simulated, for clients that interpolate. */
  t: number;
  nextTickAt: number;
  pointsTo: number;
  order: SeatId[];
  players: Record<SeatId, PongPlayerState>;
  ball: PongBall;
  /** Ticks left before the ball moves again after a point. */
  serveTicks: number;
  lastScorer: SeatId | null;
  result: GameResult | null;
}

export interface PongView {
  t: number;
  order: SeatId[];
  players: Record<SeatId, { y: number; score: number }>;
  /** The direction the viewer is holding, so a computer player can tell
   *  whether to start a move, stop one, or leave its paddle alone. */
  holding: 'up' | 'down' | null;
  ball: PongBall;
  serveInMs: number;
  lastScorer: SeatId | null;
  result: GameResult | null;
  you: SeatId | null;
}

const SEATS = ['amber', 'teal'] as const;

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function serveBall(towards: SeatId): PongBall {
  const dir = towards === SEATS[0] ? -1 : 1;
  return { x: COURT.w / 2, y: COURT.h / 2, vx: dir * BALL_SPEED, vy: BALL_SPEED * 0.35 };
}

function step(s: PongState): void {
  const dt = TICK_MS / 1000;
  const left = s.order[0], right = s.order[1];
  for (const seat of s.order) {
    const p = s.players[seat];
    const dy = (p.down ? 1 : 0) - (p.up ? 1 : 0);
    p.y = clamp(p.y + dy * PADDLE_SPEED * dt, 0, COURT.h - PADDLE.h);
  }
  if (s.serveTicks > 0) { s.serveTicks--; return; }

  const ball = s.ball;
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;
  if (ball.y < BALL_R) { ball.y = BALL_R + (BALL_R - ball.y); ball.vy = Math.abs(ball.vy); }
  if (ball.y > COURT.h - BALL_R) { ball.y = COURT.h - BALL_R - (ball.y - (COURT.h - BALL_R)); ball.vy = -Math.abs(ball.vy); }

  const hit = (seat: SeatId, edge: number, incoming: number) => {
    const p = s.players[seat];
    if (incoming * ball.vx <= 0) return false;
    const band = incoming < 0 ? [edge, edge + PADDLE.w] : [edge - PADDLE.w, edge];
    const crossed = incoming < 0
      ? ball.x - BALL_R <= band[1] && ball.x - BALL_R >= band[0] - Math.abs(ball.vx * dt)
      : ball.x + BALL_R >= band[0] && ball.x + BALL_R <= band[1] + Math.abs(ball.vx * dt);
    return crossed && ball.y + BALL_R >= p.y && ball.y - BALL_R <= p.y + PADDLE.h;
  };

  if (hit(left, PADDLE.inset, -1)) {
    ball.x = PADDLE.inset + PADDLE.w + BALL_R;
    const offset = clamp((ball.y - (s.players[left].y + PADDLE.h / 2)) / (PADDLE.h / 2), -1, 1);
    ball.vx = Math.min(Math.abs(ball.vx) * 1.04, BALL_SPEED * 1.6);
    ball.vy = clamp(offset * ball.vx * 0.9 + ((s.players[left].down ? 1 : 0) - (s.players[left].up ? 1 : 0)) * 6, -ball.vx, ball.vx);
  } else if (hit(right, COURT.w - PADDLE.inset, 1)) {
    ball.x = COURT.w - PADDLE.inset - BALL_R;
    const offset = clamp((ball.y - (s.players[right].y + PADDLE.h / 2)) / (PADDLE.h / 2), -1, 1);
    ball.vx = -Math.min(Math.abs(ball.vx) * 1.04, BALL_SPEED * 1.6);
    ball.vy = clamp(offset * Math.abs(ball.vx) * 0.9 + ((s.players[right].down ? 1 : 0) - (s.players[right].up ? 1 : 0)) * 6, -Math.abs(ball.vx), Math.abs(ball.vx));
  }

  let scorer: SeatId | null = null;
  if (ball.x + BALL_R < 0) scorer = right;
  else if (ball.x - BALL_R > COURT.w) scorer = left;
  if (!scorer) return;

  const conceded = scorer === left ? right : left;
  s.players[scorer].score++;
  s.lastScorer = scorer;
  s.serveTicks = SERVE_TICKS;
  s.ball = serveBall(conceded);
  if (s.players[scorer].score >= s.pointsTo) {
    s.result = { winner: scorer, placings: [[scorer], [conceded]], reason: `first to ${s.pointsTo}` };
  }
}

function advance(state: PongState, now: number): PongState {
  const steps = Math.min(MAX_STEPS, Math.floor((now - state.nextTickAt) / TICK_MS) + 1);
  let next = state.nextTickAt + steps * TICK_MS;
  if (next < now) next = now + TICK_MS;
  const s: PongState = {
    ...state,
    t: state.t + steps,
    nextTickAt: next,
    players: Object.fromEntries(state.order.map((seat) => [seat, { ...state.players[seat] }])),
    ball: { ...state.ball },
  };
  for (let i = 0; i < steps && !s.result; i++) step(s);
  return s;
}

export const pong: GameModule<PongState, PongConfig> = {
  id: 'pong',
  name: 'Paddle Duel',
  description: 'Two players, one ball: hold up or down to move your paddle. First to seven points wins.',
  howToPlay: {
    goal: 'Get the ball past the other player’s paddle. First to the target score wins.',
    sections: [
      { title: 'Moving', points: [
        'Hold ↑/↓ or W/S, or the on-screen buttons. Your paddle keeps moving while you hold the direction.',
        'Both paddles move at the same speed, and the ball leaves your paddle at a steeper angle the further from the middle it hits.',
      ] },
      { title: 'Scoring', points: [
        'A point goes to whoever did not concede the ball. The ball then returns to the middle and waits a moment before play resumes.',
        'The server runs the game on a fixed tick, so watchers see the same game live or with the room’s delay.',
      ] },
    ],
  },
  seats: SEATS.map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1) })),
  minPlayers: 2,
  defaultConfig: { pointsTo: 7 },
  parseConfig(raw) {
    const n = (raw as { pointsTo?: unknown } | null)?.pointsTo;
    const v = typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : 7;
    return { pointsTo: clamp(v, 3, 15) };
  },
  describeConfig: (c) => `First to ${c.pointsTo}`,
  noTurns: true,

  create(config, now, ctx: GameContext) {
    const order = ctx.seats.slice(0, 2) as SeatId[];
    if (order.length !== 2) throw new Error('Paddle Duel needs two players');
    const players = Object.fromEntries(order.map((seat) => [seat, {
      y: (COURT.h - PADDLE.h) / 2, up: false, down: false, score: 0,
    }]));
    return {
      t: 0, nextTickAt: now + TICK_MS, pointsTo: config.pointsTo, order,
      players, ball: serveBall(order[1]), serveTicks: 0, lastScorer: null, result: null,
    };
  },

  act(state, seat, raw) {
    if (state.result) return { error: 'The game is over' };
    if (!state.players[seat]) return { error: 'You are not playing' };
    const a = raw as { type?: unknown; dir?: unknown; on?: unknown };
    if (a?.type !== 'move' || (a.dir !== 'up' && a.dir !== 'down') || typeof a.on !== 'boolean') {
      return { error: 'Unknown request' };
    }
    const p = state.players[seat];
    if (p[a.dir] === a.on) return { state };
    return { state: { ...state, players: { ...state.players, [seat]: { ...p, [a.dir]: a.on } } } };
  },

  tick(state, now) {
    if (state.result || now < state.nextTickAt) return null;
    return advance(state, now);
  },

  nextDeadline: (state) => (state.result ? null : state.nextTickAt),
  pause: (state, ms) => ({ ...state, nextTickAt: state.nextTickAt + ms }),
  result: (state) => state.result,

  view(state, _now, viewer) {
    return {
      t: state.t,
      order: state.order,
      players: Object.fromEntries(state.order.map((seat) => [seat, {
        y: state.players[seat].y, score: state.players[seat].score,
      }])),
      holding: viewer && state.players[viewer]
        ? state.players[viewer].down ? 'down' : state.players[viewer].up ? 'up' : null
        : null,
      ball: { ...state.ball },
      serveInMs: state.serveTicks * TICK_MS,
      lastScorer: state.lastScorer,
      result: state.result,
      you: viewer,
    };
  },
};
