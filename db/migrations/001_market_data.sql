-- 001: Tiingo end-of-day market data.
-- For databases created from schema.sql before this change; schema.sql already includes it.
-- Idempotent: safe to run more than once.
SET search_path = ib, public;

ALTER TYPE exchange_code ADD VALUE IF NOT EXISTS 'NYSEARCA';
ALTER TYPE exchange_code ADD VALUE IF NOT EXISTS 'NYSEMKT';
ALTER TYPE exchange_code ADD VALUE IF NOT EXISTS 'BATS';

ALTER TABLE price_candles
  ADD COLUMN IF NOT EXISTS open       numeric(18,4),
  ADD COLUMN IF NOT EXISTS high       numeric(18,4),
  ADD COLUMN IF NOT EXISTS low        numeric(18,4),
  ADD COLUMN IF NOT EXISTS adj_close  numeric(18,4),
  ADD COLUMN IF NOT EXISTS volume     bigint,
  ADD COLUMN IF NOT EXISTS source     text NOT NULL DEFAULT 'licensed_feed',
  ADD COLUMN IF NOT EXISTS fetched_at timestamptz NOT NULL DEFAULT now();
