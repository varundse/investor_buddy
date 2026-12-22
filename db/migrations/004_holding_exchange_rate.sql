-- 004: each holding keeps the exchange rate from the import (units of its currency per 1 USD; 1 for USD),
-- so totals can be shown in US dollars. NULL for lots imported before this change (the app then uses the
-- latest rate it knows). For databases created from schema.sql before this change; schema.sql already
-- includes it. Idempotent: safe to run more than once.
SET search_path = ib, public;

ALTER TABLE ib.holdings ADD COLUMN IF NOT EXISTS fx_rate numeric(12,6);
DO $$ BEGIN
  ALTER TABLE ib.holdings ADD CONSTRAINT holdings_fx_rate_positive CHECK (fx_rate IS NULL OR fx_rate > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
