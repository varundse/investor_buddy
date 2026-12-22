-- 002: allow screenshot / voice notes without an uploaded file yet.
-- The web app saves the caption or transcript text now; file upload comes later.
-- For databases created from schema.sql before this change; schema.sql already includes it.
-- Idempotent: safe to run more than once.
SET search_path = ib, public;

DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'ib.notes'::regclass AND contype = 'c'
              AND pg_get_constraintdef(oid) LIKE '%attachment_key%'
  LOOP
    EXECUTE format('ALTER TABLE ib.notes DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
