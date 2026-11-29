import { useEffect, useRef, useState } from 'react';
import { BALL_R, COURT, PADDLE, type PongView } from '../../shared/games/pong';
import { GameActions } from '../kit/kit';
import type { GameClient, StageProps } from './types';
import './pong.css';

const pct = (n: number, total: number) => `${(n / total) * 100}%`;

function PongStage({ snap, send }: StageProps) {
  const v = snap.game.view as PongView | null;
  const playing = snap.game.status === 'playing';
  const mine = (snap.you.seat as string | null) ?? null;
  const sendRef = useRef(send);
  sendRef.current = send;

  useEffect(() => {
    if (!playing || !mine) return;
    const held = new Set<'up' | 'down'>();
    const move = (dir: 'up' | 'down', on: boolean) =>
      sendRef.current({ t: 'act', action: { type: 'move', dir, on } });
    const direction = (key: string): 'up' | 'down' | null => {
      const k = key.toLowerCase();
      if (k === 'arrowup' || k === 'w') return 'up';
      if (k === 'arrowdown' || k === 's') return 'down';
      return null;
    };
    const press = (e: KeyboardEvent, on: boolean) => {
      const dir = direction(e.key);
      if (!dir) return;
      e.preventDefault();
      if (on ? held.has(dir) : !held.has(dir)) return;
      if (on) held.add(dir); else held.delete(dir);
      move(dir, on);
    };
    const down = (e: KeyboardEvent) => press(e, true);
    const up = (e: KeyboardEvent) => press(e, false);
    const release = () => { for (const dir of held) move(dir, false); held.clear(); };
    const blur = () => release();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      release();
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [playing, mine]);

  const order = v?.order ?? ['amber', 'teal'];
  const ball = v?.ball;
  const hold = (dir: 'up' | 'down', on: boolean) => {
    if (playing && mine) send({ t: 'act', action: { type: 'move', dir, on } });
  };

  return (
    <GameActions snap={snap} send={send} minPlayers={2} resign={false}>
      <div className="pong-stage">
        <div className="pong-score">
          {order.map((seat) => (
            <span key={seat} className={`pong-point ${seat}`}>
              {seat}: {v?.players?.[seat]?.score ?? 0}
            </span>
          ))}
          {v?.serveInMs ? <span className="hint">serving…</span> : null}
        </div>
        <div className="pong-court" style={{ aspectRatio: `${COURT.w} / ${COURT.h}` }}>
          <div className="pong-net" />
          {order.map((seat, i) => {
            const player = v?.players?.[seat];
            return (
              <div
                key={seat}
                className={`pong-paddle ${seat}`}
                style={{
                  left: pct(i === 0 ? PADDLE.inset : COURT.w - PADDLE.inset - PADDLE.w, COURT.w),
                  top: pct(player?.y ?? (COURT.h - PADDLE.h) / 2, COURT.h),
                  width: pct(PADDLE.w, COURT.w),
                  height: pct(PADDLE.h, COURT.h),
                }}
              />
            );
          })}
          {ball && (
            <div
              className="pong-ball"
              style={{
                left: pct(ball.x - BALL_R, COURT.w),
                top: pct(ball.y - BALL_R, COURT.h),
                width: pct(BALL_R * 2, COURT.w),
                height: pct(BALL_R * 2, COURT.h),
              }}
            />
          )}
        </div>
        {mine && playing ? (
          <div className="pong-controls">
            <button
              className="pong-hold"
              disabled={!playing}
              aria-label="Move up"
              onPointerDown={() => hold('up', true)}
              onPointerUp={() => hold('up', false)}
              onPointerLeave={() => hold('up', false)}
              onPointerCancel={() => hold('up', false)}
            >▲</button>
            <button
              className="pong-hold"
              disabled={!playing}
              aria-label="Move down"
              onPointerDown={() => hold('down', true)}
              onPointerUp={() => hold('down', false)}
              onPointerLeave={() => hold('down', false)}
              onPointerCancel={() => hold('down', false)}
            >▼</button>
          </div>
        ) : <p className="hint">Arrow keys or W/S move your paddle. Watchers see the same game.</p>}
      </div>
    </GameActions>
  );
}

function PongConfigPicker({ value, onChange, disabled }: {
  value: unknown; onChange(v: unknown): void; disabled?: boolean;
}) {
  const [points, setPoints] = useState(() => {
    const n = (value as { pointsTo?: number } | null)?.pointsTo;
    return typeof n === 'number' ? n : 7;
  });
  return (
    <label className="field">
      Points to win
      <input
        type="number"
        min={3}
        max={15}
        value={points}
        disabled={disabled}
        onChange={(e) => {
          const n = Math.min(15, Math.max(3, Number(e.target.value) || 7));
          setPoints(n);
          onChange({ pointsTo: n });
        }}
      />
    </label>
  );
}

export const pongClient: GameClient = {
  id: 'pong',
  Stage: PongStage,
  ConfigPicker: PongConfigPicker,
};
