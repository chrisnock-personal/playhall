-- Session versions (#146): a session token carries its account's version, and
-- changing the password raises it, so older sessions stop working.
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
