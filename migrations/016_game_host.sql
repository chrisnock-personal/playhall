-- Who hosted the room when the game was played (#149 follow-up). Replay
-- access used the room's *current* host, so someone who became the host later
-- could replay a game they never saw. Games now record the host at the moment
-- the game is stored. Existing games take their room's current host: the best
-- available guess, and the only one, for games played before this column.
-- A deleted host leaves the game with no recorded host (SET NULL), as the other
-- user links on results do; deleting them must not fail (GH #156).
ALTER TABLE games ADD COLUMN IF NOT EXISTS host_id UUID REFERENCES users(id) ON DELETE SET NULL;
UPDATE games g SET host_id = r.host_id
  FROM rooms r
 WHERE r.id = g.room_id AND g.host_id IS NULL;
