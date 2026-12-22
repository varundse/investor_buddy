# Investor Buddy — database

`schema.sql` is the PostgreSQL schema (15+) behind the UI mock's draft API contract (`../ui-mock/data.js`).
Everything lives in schema `ib`. Load with `psql -f schema.sql` (one transaction, no extensions needed).

**Migrations.** `migrations/NNN_*.sql` bring a database created from an older `schema.sql` up to date. Each is idempotent,
and `schema.sql` already includes them all. Apply with `npm run db:migrate` in `server/`:
- `001_market_data.sql`: Tiingo exchanges and OHLCV/source columns on `price_candles`
- `002_notes_without_attachments.sql`: screenshot/voice notes no longer require `attachment_key` (the app saves the caption or transcript before file upload exists)
- `003_note_intent.sql`: `notes.intent` (`buy`, `sell`, `fyi`), picked when pinning a note on a chart
- `004_holding_exchange_rate.sql`: `holdings.fx_rate`, the CSV's exchange rate (currency per 1 USD), used for USD totals

## Mock → tables

| Mock key (`data.js`) | Table(s) |
|---|---|
| `user` | `users`, `auth_identities` (Google / email sign-in) |
| `connections` | `broker_connections` (tokens stored encrypted; any broker can be `manual_upload` via CSV import; Vested is CSV-only) |
| CSV import (`../server`) | `uploads` — one row per broker in a file, sharing `batch_id` (parsed rows, diff) |
| `holdings` | `holdings` — one row per broker lot |
| positions | view `positions` — lots grouped per stock, weighted average |
| `trades` | `trades` — persisted on every sync (Kite only returns today's orders); Vested rows are `upload_inferred` |
| `sync_events` | `sync_events` — Inbox "why did you buy/sell?" |
| `theses` | `theses` (one open per stock), `thesis_points` (assumptions, change-my-mind), `thesis_revisions` |
| `notes` | `notes` (optional `anchor_date`/`anchor_price`; full-text search) |
| Bought/Sold tag on notes | view `note_trade_tags` — same calendar day in the user's time zone, merged per side |
| `triggers` | `triggers` (`type` ↔ `runs_on` enforced; `kite_alert_uuid` for Kite alerts; `due_on` for scheduler/events) |
| `trigger_events` | `trigger_events` |
| `decisions` | `decisions` (linked to a trigger event or a sync event) |
| `briefs` | `briefs`, `brief_assumption_checks`, `brief_items` |
| `dashboard` | `dashboard_items` (`watchlist` / `hidden` exceptions); view `hub_instruments` |
| `instruments`, `prices`, `quotes`, `fx` | `instruments`, `price_candles`, `quotes`, `fx_rates` — licensed feed, shared by all users |
| event feed | `corporate_events` |

## Rules enforced in the database

- One open thesis per user per stock (partial unique index); closed theses keep history.
- A note's thesis must be for the same user and stock; writing a thesis adopts the stock's earlier notes.
- Trigger `type` must match `runs_on` (price types → `kite_alert`/`price_watch`, `time` → `scheduler`, `event` → `event_feed`); an active Kite alert must have its Kite id.
- NSE/BSE instruments are INR, US instruments USD. Broker trade ids are unique per connection (idempotent sync).
- Row-level security on every user table: the API runs `SET LOCAL app.user_id = '<uuid>'` per request. Views are `security_invoker`.

Left to the service layer: choosing `kite_alert` vs `price_watch` (needs NSE/BSE **and** Zerodha connected), token encryption, and marking Vested `stale` after `stale_after_days`.
