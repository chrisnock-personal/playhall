// Retention for chat in closed rooms (issue #195).
//
// Limits (set by env; 0 turns one off; whichever is hit first applies):
//   CHAT_MAX_DAYS  default 365   chat of closed rooms older than this is deleted
//   CHAT_MAX_MB    default 2048  size cap on that chat; the oldest is deleted first
//
// Never removed: any chat of an open room, and the newest chat line of the
// closed rooms when the size cap runs. Chat is deleted only from chat_messages.
// Game results, tournaments and reports are not touched (owner decides).

import type { Db } from './db';

const MB = 1024 * 1024;

export interface ChatLimits {
  days: number;
  bytes: number;
}

export function chatLimitsFromEnv(env: NodeJS.ProcessEnv = process.env): ChatLimits {
  const num = (name: string, fallback: number): number => {
    const raw = env[name];
    if (raw === undefined || raw.trim() === '') return fallback;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  return { days: num('CHAT_MAX_DAYS', 365), bytes: Math.floor(num('CHAT_MAX_MB', 2048) * MB) };
}

export interface CullResult {
  aged: number;
  sized: number;
}

/** Deletes chat of closed rooms past the limits. Returns how many lines each rule removed. */
export async function cullClosedChat(db: Db, limits: ChatLimits): Promise<CullResult> {
  let aged = 0;
  let sized = 0;
  if (limits.days > 0) {
    const res = await db.query(
      `DELETE FROM chat_messages m USING rooms r
        WHERE r.id = m.room_id AND r.closed_at IS NOT NULL
          AND m.created_at < now() - ($1::float8 * interval '1 day')`,
      [limits.days],
    );
    aged = res.rowCount ?? 0;
  }
  if (limits.bytes > 0) {
    const res = await db.query(
      `DELETE FROM chat_messages WHERE id IN (
         SELECT id FROM (
           SELECT id, total,
                  COALESCE(SUM(bytes) OVER (ORDER BY created_at, id
                           ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before
             FROM (
               SELECT m.id, m.created_at, pg_column_size(m.*) AS bytes,
                      SUM(pg_column_size(m.*)) OVER () AS total
                 FROM chat_messages m JOIN rooms r ON r.id = m.room_id
                WHERE r.closed_at IS NOT NULL
             ) sized
         ) ranked
         WHERE total > $1 AND before < total - $1
           AND id <> (SELECT m.id FROM chat_messages m JOIN rooms r ON r.id = m.room_id
                       WHERE r.closed_at IS NOT NULL
                       ORDER BY m.created_at DESC, m.id DESC LIMIT 1)
       )`,
      [limits.bytes],
    );
    sized = res.rowCount ?? 0;
  }
  if (aged || sized) console.log(`[retention] chat: removed ${aged} past the age limit, ${sized} over the size limit`);
  return { aged, sized };
}

/** Runs the cull now and then every hour. The timer does not keep the process alive. */
export function startChatRetention(db: Db, env: NodeJS.ProcessEnv = process.env): NodeJS.Timeout {
  const limits = chatLimitsFromEnv(env);
  const run = () => {
    cullClosedChat(db, limits).catch((err: Error) => console.error('[retention] chat cull failed:', err.message));
  };
  run();
  const timer = setInterval(run, 60 * 60 * 1000);
  timer.unref();
  return timer;
}
