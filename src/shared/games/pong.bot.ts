// A Pong computer player (#105). The room calls this after every tick, with
// the same view a person at that seat sees. It works out where the ball will
// cross the paddle, then asks to start or stop holding a direction; the room
// applies only actions that change the state, so a bot that is already on
// course sends nothing. Gentle bots react slowly and aim loosely, strong ones
// read the ball exactly.

import type { BotLevel } from '../bots';
import type { SeatId } from '../game';
import { BALL_R, COURT, PADDLE, TICK_MS, type PongBall, type PongView } from './pong';

const DT = TICK_MS / 1000;
const LEVELS: Record<BotLevel, { reaction: number; jitter: number }> = {
  gentle: { reaction: 12, jitter: 40 },
  fair: { reaction: 5, jitter: 5 },
  strong: { reaction: 1, jitter: 0.3 },
};

function reflect(y: number, vy: number): { y: number; vy: number } {
  if (y < BALL_R) return { y: BALL_R + (BALL_R - y), vy: Math.abs(vy) };
  if (y > COURT.h - BALL_R) return { y: COURT.h - BALL_R - (y - (COURT.h - BALL_R)), vy: -Math.abs(vy) };
  return { y, vy };
}

/** Where the ball would be now if the bot only saw the position `delay` ticks
 *  ago. The wall bounces are replayed, so a delayed view still tracks a ball
 *  that has since bounced. */
function delayed(ball: PongBall, delay: number): PongBall {
  let { x, y, vx, vy } = ball;
  for (let i = 0; i < delay; i++) {
    x -= vx * DT;
    ({ y, vy } = reflect(y - vy * DT, vy));
  }
  return { x, y, vx, vy };
}

/** The height at which the ball reaches this bot's paddle, or the middle of
 *  the court when the ball is going away. */
export function interceptY(ball: PongBall, seat: SeatId, order: SeatId[], delay: number): number {
  const left = seat === order[0];
  const b = delayed(ball, delay);
  if (left ? b.vx >= 0 : b.vx <= 0) return COURT.h / 2;
  const edge = left ? PADDLE.inset + PADDLE.w : COURT.w - PADDLE.inset - PADDLE.w;
  let { x, y, vy } = b;
  for (let i = 0; i < 300; i++) {
    x += b.vx * DT;
    ({ y, vy } = reflect(y + vy * DT, vy));
    if (left ? x - BALL_R <= edge : x + BALL_R >= edge) return y;
  }
  return y;
}

/** A stable wobble per reaction window: aim stays put between decisions
 *  instead of jittering every tick. */
function wobble(seat: string, bucket: number): number {
  let h = 2166136261;
  for (const ch of `${seat}:${bucket}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) / 0xffffffff) * 2 - 1;
}

export function pongBot(view: unknown, seat: SeatId, _random: () => number, _words?: unknown, level: BotLevel = 'fair'): unknown | null {
  const v = view as PongView;
  if (v.result || !v.players[seat]) return null;
  const p = v.players[seat];
  const { reaction, jitter } = LEVELS[level] ?? LEVELS.fair;
  const target = v.serveInMs > 0
    ? COURT.h / 2
    : interceptY(v.ball, seat, v.order, reaction) + wobble(seat, Math.floor(v.t / reaction)) * jitter;
  const centre = p.y + PADDLE.h / 2;
  const desired = Math.abs(target - centre) < 0.8 ? null : target < centre ? 'up' : 'down';
  if (desired === v.holding) return null;
  if (v.holding) return { type: 'move', dir: v.holding, on: false };
  if (desired) return { type: 'move', dir: desired, on: true };
  return null;
}
