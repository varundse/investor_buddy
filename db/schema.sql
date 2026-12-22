-- Investor Buddy — PostgreSQL schema (v1)
--
-- Derived from the UI mock's draft API contract (ui-mock/data.js, ui-mock/README.md).
-- Target: PostgreSQL 15+ (gen_random_uuid() is built in; NULLS NOT DISTINCT needs 15).
--
-- Ownership, as in the mock:
--   Brokers own holdings and trades (we never place orders).
--   Investor Buddy owns theses, notes, triggers, briefs, decisions, dashboard layout.
--   A licensed market-data feed owns prices, FX and corporate events (NOT Kite data).
--
-- Conventions:
--   * Every user-owned table carries user_id, so row-level security is one policy per table;
--     child tables (thesis_points, thesis_revisions, brief_*) are scoped through their parent.
--   * Money is NUMERIC(18,4) in the instrument's own currency; quantities are NUMERIC(18,6)
--     because US brokers (Vested, INDmoney) allow fractional shares.
--   * All timestamps are TIMESTAMPTZ. "Same day" (note ↔ trade tags) uses the user's time zone.
--   * One thesis per user per instrument at a time, across all brokers.

BEGIN;

CREATE SCHEMA IF NOT EXISTS ib;
SET search_path = ib, public;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
CREATE TYPE broker              AS ENUM ('zerodha', 'indmoney', 'vested');
CREATE TYPE connection_method   AS ENUM ('api_oauth', 'api', 'manual_upload');
CREATE TYPE connection_status   AS ENUM ('connected', 'expired', 'stale', 'error', 'disconnected');
CREATE TYPE currency_code       AS ENUM ('INR', 'USD');
CREATE TYPE exchange_code       AS ENUM ('NSE', 'BSE', 'NASDAQ', 'NYSE', 'NYSEARCA', 'NYSEMKT', 'BATS');  -- last three: US listings from Tiingo (ETFs, AMEX, Cboe BZX)
CREATE TYPE trade_side          AS ENUM ('BUY', 'SELL');
CREATE TYPE trade_source        AS ENUM ('api', 'upload_inferred', 'manual');
CREATE TYPE sync_event_type     AS ENUM ('BUY', 'SELL');
CREATE TYPE sync_event_status   AS ENUM ('pending', 'done', 'dismissed');
CREATE TYPE sync_source         AS ENUM ('api', 'upload');
CREATE TYPE thesis_status       AS ENUM ('intact', 'review', 'weakening', 'closed');
CREATE TYPE thesis_point_kind   AS ENUM ('assumption', 'change_my_mind');
CREATE TYPE note_kind           AS ENUM ('text', 'link', 'screenshot', 'voice');
CREATE TYPE note_stance         AS ENUM ('strengthens', 'weakens', 'neutral');
CREATE TYPE note_intent         AS ENUM ('buy', 'sell', 'fyi');                -- chart note: about a buy, a sell, or FYI
CREATE TYPE trigger_type        AS ENUM ('price', 'pct_move', 'target', 'time', 'event');
CREATE TYPE trigger_runs_on     AS ENUM ('kite_alert', 'price_watch', 'scheduler', 'event_feed');
CREATE TYPE trigger_status      AS ENUM ('proposed', 'active', 'fired', 'dismissed');
CREATE TYPE trigger_event_status AS ENUM ('unreviewed', 'reviewed');
CREATE TYPE decision_kind       AS ENUM ('hold', 'revise', 'plan_to_sell', 'snooze', 'added', 'trimmed', 'sold');
CREATE TYPE assumption_verdict  AS ENUM ('holds', 'at_risk', 'broken');
CREATE TYPE brief_impact        AS ENUM ('supports', 'challenges', 'neutral');
CREATE TYPE dashboard_state     AS ENUM ('watchlist', 'hidden');
CREATE TYPE upload_status       AS ENUM ('previewed', 'committed', 'discarded');

-- ---------------------------------------------------------------------------
-- Users & auth  (own sign-in: a Vested-only user has no Zerodha login)
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL,
  email           text,
  base_currency   currency_code NOT NULL DEFAULT 'INR',
  time_zone       text NOT NULL DEFAULT 'Asia/Kolkata',     -- used for "same day" note/trade matching
  notification_prefs jsonb NOT NULL DEFAULT '{}'::jsonb,    -- Account screen toggles
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email)) WHERE email IS NOT NULL;   -- case-insensitive

CREATE TABLE auth_identities (                              -- POST /auth/google, /auth/email
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  provider        text NOT NULL CHECK (provider IN ('google', 'email')),
  provider_uid    text NOT NULL,                            -- Google sub, or the email address
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_login_at   timestamptz,
  UNIQUE (provider, provider_uid)
);

-- ---------------------------------------------------------------------------
-- Reference data from the licensed feed
-- ---------------------------------------------------------------------------
CREATE TABLE instruments (                                  -- GET /instruments?q=
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  symbol          text NOT NULL,
  exchange        exchange_code NOT NULL,
  name            text NOT NULL,
  currency        currency_code NOT NULL,
  isin            text,
  kite_instrument_token bigint,                             -- needed to create Kite alerts (NSE/BSE only)
  is_active       boolean NOT NULL DEFAULT true,
  UNIQUE (exchange, symbol),
  CHECK ((exchange IN ('NSE', 'BSE')) = (currency = 'INR'))
);
CREATE INDEX instruments_search_idx ON instruments USING gin (to_tsvector('simple', symbol || ' ' || name));

CREATE TABLE price_candles (                                -- GET /prices/:symbol   (daily bars; cache of the feed)
  instrument_id   uuid NOT NULL REFERENCES instruments ON DELETE CASCADE,
  trade_date      date NOT NULL,
  open            numeric(18,4),
  high            numeric(18,4),
  low             numeric(18,4),
  close           numeric(18,4) NOT NULL,                   -- as traded (charts)
  adj_close       numeric(18,4),                            -- split/dividend adjusted (returns)
  volume          bigint,
  source          text NOT NULL DEFAULT 'licensed_feed',    -- 'tiingo' for end-of-day bars from Tiingo
  fetched_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (instrument_id, trade_date)
);

CREATE TABLE quotes (                                       -- GET /quotes?symbols=  (latest only; 15-min delayed)
  instrument_id   uuid PRIMARY KEY REFERENCES instruments ON DELETE CASCADE,
  ltp             numeric(18,4) NOT NULL,
  prev_close      numeric(18,4) NOT NULL,
  as_of           timestamptz NOT NULL
);

CREATE TABLE fx_rates (                                     -- GET /fx
  pair            text NOT NULL CHECK (pair = 'USDINR'),
  as_of           timestamptz NOT NULL,
  rate            numeric(12,6) NOT NULL CHECK (rate > 0),
  PRIMARY KEY (pair, as_of)
);

CREATE TABLE corporate_events (                             -- feed for event triggers (results dates, business updates)
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  instrument_id   uuid NOT NULL REFERENCES instruments ON DELETE CASCADE,
  event           text NOT NULL,                            -- 'results' | 'business_update' | 'dividend' | ...
  expected_on     date,
  occurred_at     timestamptz,
  detail          text,
  source          text NOT NULL DEFAULT 'licensed_feed',
  UNIQUE NULLS NOT DISTINCT (instrument_id, event, expected_on)
);

-- ---------------------------------------------------------------------------
-- Broker connections, uploads, holdings, trades
-- ---------------------------------------------------------------------------
CREATE TABLE broker_connections (                           -- GET /connections
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  broker          broker NOT NULL,
  method          connection_method NOT NULL,
  status          connection_status NOT NULL,
  account_id      text,                                     -- broker's client id; null for Vested
  access_token_enc bytea,                                   -- encrypted at the app layer (KMS); never plaintext
  refresh_token_enc bytea,
  session_expires_at timestamptz,                           -- Kite: 6 AM IST next day
  last_synced_at  timestamptz,
  stale_after_days int CHECK (stale_after_days > 0),        -- manual uploads only (Vested: 14)
  last_error      text,
  connected_at    timestamptz NOT NULL DEFAULT now(),
  disconnected_at timestamptz,
  UNIQUE (user_id, broker),
  -- Any broker can be fed by CSV import (manual_upload); Vested has no API, Kite is the only OAuth one.
  CHECK (broker <> 'vested' OR method = 'manual_upload'),
  CHECK (method <> 'api_oauth' OR broker = 'zerodha'),
  CHECK (method <> 'manual_upload' OR (access_token_enc IS NULL AND refresh_token_enc IS NULL))
);

CREATE TABLE uploads (                                      -- POST /api/imports (preview), /api/imports/:batch/commit
  -- One row per broker in an uploaded CSV; rows from the same file share batch_id.
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id        uuid NOT NULL,
  user_id         uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  connection_id   uuid NOT NULL REFERENCES broker_connections ON DELETE CASCADE,
  file_name       text NOT NULL,
  file_sha256     text NOT NULL,
  column_mapping  jsonb,                                    -- null for the fixed import format; set when columns were mapped (Vested raw export)
  parsed_rows     jsonb NOT NULL,                           -- [{ symbol, exchange, quantity, average_price, first_bought_on, name, line }]
  missing_as_sold boolean NOT NULL DEFAULT true,            -- stocks held before but absent from the file are sold
  diff            jsonb NOT NULL,                           -- [{ symbol, change: new|more|fewer|missing, qty_delta, implied_price, treat_as_sold }]
  status          upload_status NOT NULL DEFAULT 'previewed',
  created_at      timestamptz NOT NULL DEFAULT now(),
  committed_at    timestamptz,
  CHECK ((status = 'committed') = (committed_at IS NOT NULL))
);
CREATE INDEX uploads_user_idx ON uploads (user_id, created_at DESC);
CREATE INDEX uploads_batch_idx ON uploads (batch_id);

CREATE TABLE holdings (                                     -- GET /holdings: one row per broker lot
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  connection_id   uuid NOT NULL REFERENCES broker_connections ON DELETE CASCADE,
  instrument_id   uuid NOT NULL REFERENCES instruments,
  quantity        numeric(18,6) NOT NULL CHECK (quantity > 0),   -- fully sold lots are deleted
  average_price   numeric(18,4) NOT NULL CHECK (average_price >= 0),
  fx_rate         numeric(12,6) CONSTRAINT holdings_fx_rate_positive CHECK (fx_rate IS NULL OR fx_rate > 0),  -- currency per 1 USD from the import (1 for USD)
  first_bought_on timestamptz,
  synced_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (connection_id, instrument_id)
  -- Kite's last_price is deliberately not stored or shown: quotes come from the licensed feed.
);
CREATE INDEX holdings_user_instrument_idx ON holdings (user_id, instrument_id);

CREATE TABLE trades (                                       -- GET /trades?symbol=
  -- Kite only returns the current day's orders, so every sync must persist fills here.
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  connection_id   uuid NOT NULL REFERENCES broker_connections ON DELETE CASCADE,
  instrument_id   uuid NOT NULL REFERENCES instruments,
  side            trade_side NOT NULL,
  quantity        numeric(18,6) NOT NULL CHECK (quantity > 0),
  price           numeric(18,4) NOT NULL CHECK (price >= 0),
  executed_at     timestamptz NOT NULL,
  source          trade_source NOT NULL,
  broker_trade_id text,                                     -- idempotency key from the broker API
  upload_id       uuid REFERENCES uploads ON DELETE SET NULL,  -- Vested: inferred from the diff, dated the upload day
  price_is_estimate boolean NOT NULL DEFAULT false,         -- Vested sells priced from the market feed
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((source = 'upload_inferred') = (upload_id IS NOT NULL))
);
CREATE UNIQUE INDEX trades_broker_trade_key ON trades (connection_id, broker_trade_id) WHERE broker_trade_id IS NOT NULL;
CREATE INDEX trades_user_instrument_idx ON trades (user_id, instrument_id, executed_at DESC);

CREATE TABLE sync_events (                                  -- GET /sync/events?status=pending  ("why did you buy?")
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  connection_id   uuid NOT NULL REFERENCES broker_connections ON DELETE CASCADE,
  instrument_id   uuid NOT NULL REFERENCES instruments,
  type            sync_event_type NOT NULL,
  quantity        numeric(18,6) NOT NULL CHECK (quantity > 0),
  price           numeric(18,4),
  source          sync_source NOT NULL,
  trade_id        uuid REFERENCES trades ON DELETE SET NULL,
  upload_id       uuid REFERENCES uploads ON DELETE SET NULL,
  status          sync_event_status NOT NULL DEFAULT 'pending',
  detected_at     timestamptz NOT NULL DEFAULT now(),
  resolved_at     timestamptz
);
CREATE INDEX sync_events_pending_idx ON sync_events (user_id, detected_at DESC) WHERE status = 'pending';

-- ---------------------------------------------------------------------------
-- Theses
-- ---------------------------------------------------------------------------
CREATE TABLE theses (                                       -- GET /theses, PATCH /theses/:id
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  instrument_id   uuid NOT NULL REFERENCES instruments,
  status          thesis_status NOT NULL DEFAULT 'intact',
  raw_reason      text NOT NULL,                            -- the user's own words (typed or transcribed)
  summary         text,                                     -- AI one-liner, user-editable
  horizon         text,                                     -- '2–3 years'
  version         int NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  closed_at       timestamptz,
  CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);
-- One open thesis per stock across brokers; closed theses keep their history.
CREATE UNIQUE INDEX theses_one_open_per_stock ON theses (user_id, instrument_id) WHERE status <> 'closed';

CREATE TABLE thesis_points (                                -- assumptions and change-my-mind conditions
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thesis_id       uuid NOT NULL REFERENCES theses ON DELETE CASCADE,
  kind            thesis_point_kind NOT NULL,
  position        smallint NOT NULL,
  body            text NOT NULL,
  retired_at      timestamptz,                              -- removed in a revision (kept for briefs/history)
  UNIQUE (thesis_id, kind, position)
);

CREATE TABLE thesis_revisions (                             -- History tab; snapshot before each PATCH
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thesis_id       uuid NOT NULL REFERENCES theses ON DELETE CASCADE,
  version         int NOT NULL,
  snapshot        jsonb NOT NULL,                           -- { summary, horizon, assumptions[], change_my_mind[] }
  reason          text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (thesis_id, version)
);

-- ---------------------------------------------------------------------------
-- Notes  (belong to a stock; join its thesis when one exists)
-- ---------------------------------------------------------------------------
CREATE TABLE notes (                                        -- GET /notes?symbol=, POST /notes
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  instrument_id   uuid NOT NULL REFERENCES instruments,
  thesis_id       uuid REFERENCES theses ON DELETE SET NULL,
  kind            note_kind NOT NULL DEFAULT 'text',
  stance          note_stance NOT NULL DEFAULT 'neutral',
  intent          note_intent,                              -- buy / sell / fyi (NULL: not set)
  body            text NOT NULL,                            -- text, link title, caption, or voice transcript
  url             text,
  attachment_key  text,                                     -- object-storage key for screenshot / voice audio (optional until upload exists)
  anchor_date     date,                                     -- pinned to a chart point (thought bubble)
  anchor_price    numeric(18,4),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  search_tsv      tsvector GENERATED ALWAYS AS (to_tsvector('english', body)) STORED,
  CHECK (kind <> 'link' OR url IS NOT NULL),
  CHECK ((anchor_date IS NULL) = (anchor_price IS NULL))
);
CREATE INDEX notes_user_instrument_idx ON notes (user_id, instrument_id, created_at DESC);
CREATE INDEX notes_thesis_idx ON notes (thesis_id) WHERE thesis_id IS NOT NULL;
CREATE INDEX notes_search_idx ON notes USING gin (search_tsv);

-- ---------------------------------------------------------------------------
-- Triggers, fired events, decisions
-- ---------------------------------------------------------------------------
CREATE TABLE triggers (                                     -- GET /triggers, POST /triggers/:id/confirm
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  thesis_id       uuid NOT NULL REFERENCES theses ON DELETE CASCADE,
  instrument_id   uuid NOT NULL REFERENCES instruments,
  type            trigger_type NOT NULL,
  runs_on         trigger_runs_on NOT NULL,
  status          trigger_status NOT NULL DEFAULT 'proposed',
  label           text NOT NULL,                            -- 'Falls 15% below my average'
  params          jsonb NOT NULL,                           -- see CHECKs below
  level           numeric(18,4),                            -- resolved price level for price-type triggers
  due_on          date,                                     -- time: review_on; event: expected_on (scheduler / feed lookups)
  origin_note_id  uuid REFERENCES notes ON DELETE SET NULL,
  ai_reason       text,                                     -- why the AI proposed it (status = proposed)
  kite_alert_uuid text,                                     -- Kite Alerts API id, runs_on = kite_alert
  kite_alert_name text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  confirmed_at    timestamptz,
  fired_at        timestamptz,
  CHECK ((type IN ('price', 'pct_move', 'target')) = (runs_on IN ('kite_alert', 'price_watch'))),
  CHECK ((type = 'time') = (runs_on = 'scheduler')),
  CHECK ((type = 'event') = (runs_on = 'event_feed')),
  CHECK (type NOT IN ('price', 'pct_move', 'target') OR level IS NOT NULL),
  CHECK (type <> 'pct_move' OR (params ? 'percent' AND params ? 'direction')),
  CHECK (type NOT IN ('price', 'target') OR params ? 'direction'),
  CHECK (type <> 'time' OR due_on IS NOT NULL),
  CHECK (type <> 'event' OR params ? 'event'),
  CHECK (runs_on <> 'kite_alert' OR status <> 'active' OR kite_alert_uuid IS NOT NULL),
  CHECK ((status = 'fired') = (fired_at IS NOT NULL))
);
-- kite_alert only for NSE/BSE with Zerodha connected — enforced in the service layer (depends on connection state).
CREATE INDEX triggers_user_status_idx ON triggers (user_id, status);
CREATE INDEX triggers_watch_idx ON triggers (instrument_id) WHERE status = 'active' AND runs_on = 'price_watch';
CREATE INDEX triggers_due_idx ON triggers (due_on) WHERE status = 'active' AND runs_on IN ('scheduler', 'event_feed');

CREATE TABLE trigger_events (                               -- Inbox
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  trigger_id      uuid NOT NULL REFERENCES triggers ON DELETE CASCADE,
  thesis_id       uuid NOT NULL REFERENCES theses ON DELETE CASCADE,
  fired_at        timestamptz NOT NULL DEFAULT now(),
  fired_detail    text NOT NULL,                            -- 'Kite alert: ASIANPAINT traded below ₹2,450.'
  price_at_fire   numeric(18,4),
  status          trigger_event_status NOT NULL DEFAULT 'unreviewed',
  reviewed_at     timestamptz,
  CHECK ((status = 'reviewed') = (reviewed_at IS NOT NULL))
);
CREATE INDEX trigger_events_inbox_idx ON trigger_events (user_id, fired_at DESC) WHERE status = 'unreviewed';

CREATE TABLE decisions (                                    -- GET /theses/:id/decisions, POST /trigger-events/:id/decision
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  thesis_id       uuid NOT NULL REFERENCES theses ON DELETE CASCADE,
  decision        decision_kind NOT NULL,
  comment         text,
  trigger_event_id uuid UNIQUE REFERENCES trigger_events ON DELETE SET NULL,
  sync_event_id   uuid UNIQUE REFERENCES sync_events ON DELETE SET NULL,   -- added / trimmed / sold
  snooze_until    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (decision <> 'snooze' OR snooze_until IS NOT NULL),
  CHECK (decision NOT IN ('added', 'trimmed', 'sold') OR sync_event_id IS NOT NULL)
);
CREATE INDEX decisions_thesis_idx ON decisions (thesis_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- AI briefs ("what changed since your thesis")
-- ---------------------------------------------------------------------------
CREATE TABLE briefs (                                       -- POST /theses/:id/briefs
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  thesis_id       uuid NOT NULL REFERENCES theses ON DELETE CASCADE,
  trigger_event_id uuid REFERENCES trigger_events ON DELETE SET NULL,
  since           timestamptz NOT NULL,
  summary         text NOT NULL,
  model           text NOT NULL,                            -- model id used to generate it
  generated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX briefs_thesis_idx ON briefs (thesis_id, generated_at DESC);

CREATE TABLE brief_assumption_checks (
  brief_id        uuid NOT NULL REFERENCES briefs ON DELETE CASCADE,
  thesis_point_id uuid NOT NULL REFERENCES thesis_points ON DELETE CASCADE,
  verdict         assumption_verdict NOT NULL,
  PRIMARY KEY (brief_id, thesis_point_id)
);

CREATE TABLE brief_items (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brief_id        uuid NOT NULL REFERENCES briefs ON DELETE CASCADE,
  position        smallint NOT NULL,
  headline        text NOT NULL,
  source          text NOT NULL,                            -- 'Company filing' | 'News' | ...
  url             text,
  item_date       date,
  impact          brief_impact NOT NULL,
  UNIQUE (brief_id, position)
);

-- ---------------------------------------------------------------------------
-- Hub membership: holdings show automatically; this stores only the exceptions
-- ---------------------------------------------------------------------------
CREATE TABLE dashboard_items (                              -- GET/PUT /dashboard
  user_id         uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  instrument_id   uuid NOT NULL REFERENCES instruments,
  state           dashboard_state NOT NULL,                 -- watchlist: not held but shown; hidden: held but not shown
  added_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, instrument_id)
);

-- ---------------------------------------------------------------------------
-- Views
-- ---------------------------------------------------------------------------

-- GET /positions: lots grouped per stock with a weighted average (one thesis per stock).
CREATE VIEW positions WITH (security_invoker = true) AS
SELECT h.user_id,
       h.instrument_id,
       sum(h.quantity)                                           AS quantity,
       round(sum(h.quantity * h.average_price) / sum(h.quantity), 4) AS average_price,
       min(h.first_bought_on)                                    AS first_bought_on,
       array_agg(c.broker ORDER BY c.broker)                     AS brokers
FROM holdings h
JOIN broker_connections c ON c.id = h.connection_id
GROUP BY h.user_id, h.instrument_id;

-- Bought/Sold tag on a note: trades in the same stock on the note's calendar day
-- (in the user's time zone), merged per side with a weighted average price.
CREATE VIEW note_trade_tags WITH (security_invoker = true) AS
SELECT n.id                                                     AS note_id,
       t.side,
       sum(t.quantity)                                          AS quantity,
       round(sum(t.quantity * t.price) / sum(t.quantity), 4)    AS average_price,
       array_agg(DISTINCT c.broker)                             AS brokers,
       count(*)                                                 AS fills
FROM notes n
JOIN users u  ON u.id = n.user_id
JOIN trades t ON t.user_id = n.user_id
             AND t.instrument_id = n.instrument_id
             AND (t.executed_at AT TIME ZONE u.time_zone)::date = (n.created_at AT TIME ZONE u.time_zone)::date
JOIN broker_connections c ON c.id = t.connection_id
GROUP BY n.id, t.side;

-- Hub cards: holdings not hidden, plus watchlist stocks.
CREATE VIEW hub_instruments WITH (security_invoker = true) AS
SELECT p.user_id, p.instrument_id, true AS held
FROM positions p
LEFT JOIN dashboard_items d ON d.user_id = p.user_id AND d.instrument_id = p.instrument_id
WHERE d.state IS DISTINCT FROM 'hidden'
UNION ALL
SELECT d.user_id, d.instrument_id, false
FROM dashboard_items d
WHERE d.state = 'watchlist'
  AND NOT EXISTS (SELECT 1 FROM positions p WHERE p.user_id = d.user_id AND p.instrument_id = d.instrument_id);

-- ---------------------------------------------------------------------------
-- Integrity helpers
-- ---------------------------------------------------------------------------

-- A note's thesis must be for the same user and stock.
CREATE FUNCTION check_note_thesis() RETURNS trigger LANGUAGE plpgsql SET search_path = ib, pg_temp AS $$
BEGIN
  IF NEW.thesis_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM theses th
       WHERE th.id = NEW.thesis_id AND th.user_id = NEW.user_id AND th.instrument_id = NEW.instrument_id) THEN
    RAISE EXCEPTION 'note % thesis % is for a different user or stock', NEW.id, NEW.thesis_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER notes_thesis_match BEFORE INSERT OR UPDATE OF thesis_id, instrument_id ON notes
  FOR EACH ROW EXECUTE FUNCTION check_note_thesis();

-- Writing a thesis adopts the stock's earlier notes (watchlist notes join the thesis).
CREATE FUNCTION adopt_notes_into_thesis() RETURNS trigger LANGUAGE plpgsql SET search_path = ib, pg_temp AS $$
BEGIN
  UPDATE notes SET thesis_id = NEW.id
  WHERE user_id = NEW.user_id AND instrument_id = NEW.instrument_id AND thesis_id IS NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER theses_adopt_notes AFTER INSERT ON theses
  FOR EACH ROW EXECUTE FUNCTION adopt_notes_into_thesis();

CREATE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql SET search_path = ib, pg_temp AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TRIGGER users_touch  BEFORE UPDATE ON users  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER theses_touch BEFORE UPDATE ON theses FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER notes_touch  BEFORE UPDATE ON notes  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ---------------------------------------------------------------------------
-- Row-level security: every user-owned table is scoped to app.user_id,
-- which the API sets per request:  SET LOCAL app.user_id = '<uuid>';
-- ---------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['auth_identities', 'broker_connections', 'uploads', 'holdings', 'trades', 'sync_events',
                           'theses', 'notes', 'triggers', 'trigger_events', 'decisions', 'briefs', 'dashboard_items']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY owner ON %I USING (user_id = current_setting('app.user_id', true)::uuid)
                      WITH CHECK (user_id = current_setting('app.user_id', true)::uuid)$p$, t);
  END LOOP;
END $$;

ALTER TABLE thesis_points           ENABLE ROW LEVEL SECURITY;
ALTER TABLE thesis_revisions        ENABLE ROW LEVEL SECURITY;
ALTER TABLE brief_items             ENABLE ROW LEVEL SECURITY;
ALTER TABLE brief_assumption_checks ENABLE ROW LEVEL SECURITY;
CREATE POLICY owner ON thesis_points    USING (EXISTS (SELECT 1 FROM theses th WHERE th.id = thesis_id));
CREATE POLICY owner ON thesis_revisions USING (EXISTS (SELECT 1 FROM theses th WHERE th.id = thesis_id));
CREATE POLICY owner ON brief_items      USING (EXISTS (SELECT 1 FROM briefs b WHERE b.id = brief_id));
CREATE POLICY owner ON brief_assumption_checks USING (EXISTS (SELECT 1 FROM briefs b WHERE b.id = brief_id));
-- (The EXISTS subqueries are themselves filtered by the parents' RLS policies.)
-- Views are security_invoker, so they respect these policies too.
-- Shared feed tables (instruments, price_candles, quotes, fx_rates, corporate_events) are readable by all users.

COMMIT;
