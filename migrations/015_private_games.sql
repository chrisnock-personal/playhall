-- Games from private rooms (#145): a password, unlisted or practice room. Only
-- the people who were in the room can replay them, and they're left out of
-- other people's stats. Set when the game is stored; older games take their
-- room's current settings.
ALTER TABLE games ADD COLUMN IF NOT EXISTS private BOOLEAN NOT NULL DEFAULT false;
UPDATE games g SET private = true
  FROM rooms r
 WHERE r.id = g.room_id
   AND (r.password_hash IS NOT NULL
        OR NOT COALESCE((r.settings->>'listed')::boolean, true)
        OR COALESCE((r.settings->>'practice')::boolean, false));
