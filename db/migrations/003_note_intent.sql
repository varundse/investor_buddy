-- 003: what a note is about: a buy, a sell, or just FYI (chosen when pinning a note on the chart).
-- NULL for notes written without one. For databases created from schema.sql before this change;
-- schema.sql already includes it. Idempotent: safe to run more than once.
SET search_path = ib, public;

DO $$ BEGIN
  CREATE TYPE ib.note_intent AS ENUM ('buy', 'sell', 'fyi');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE ib.notes ADD COLUMN IF NOT EXISTS intent ib.note_intent;
