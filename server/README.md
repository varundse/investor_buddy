# Investor Buddy server — portfolio CSV import and market data

Import holdings from Zerodha (Kite), INDmoney or Vested into PostgreSQL. You download holdings from
the broker, convert them to the fixed Investor Buddy CSV format, and upload the file on the import page.

## Run

```sh
cd server
npm install
export DATABASE_URL=postgres://user:pass@localhost:5432/investor_buddy
npm run db:init            # loads ../db/schema.sql (npm run db:init -- --reset drops schema ib first)
npm run db:migrate         # older database: applies ../db/migrations/*.sql (idempotent, keeps data)
TIINGO_API_KEY=… npm start # http://localhost:8080  (PORT to change; key optional, enables market data)
```

Tests: `npm test` runs the CSV unit tests. The integration tests also need a throwaway database:
`TEST_DATABASE_URL=postgres://… npm test`. **They drop and reload schema `ib` in that database.**

**Profiles, no login:** the browser picks a profile (a `users` row) on the "Who's using Investor Buddy?" screen
(`public/profile.js`, used by every page). The choice is kept in the `ib_profile` cookie (HttpOnly, one year) and every request runs
as that user: queries filter by `user_id` and set `app.user_id` for row-level security. Without a profile, data endpoints answer
`401 { code: "no_profile" }`. `DEV_USER_EMAIL`, if set, is a fallback user for requests without a cookie (scripts, curl).
Anyone can pick any profile, so replace `resolveUser()` in `src/server.js` with a real session lookup before deploying.

## CSV format (fixed)

```csv
broker,symbol,exchange,quantity,average_price,currency,exchange_rate,first_bought_on,name
zerodha,HDFCBANK,NSE,40,1612.40,INR,84.10,2025-10-27,HDFC Bank
indmoney,MSFT,NASDAQ,2,438.00,USD,1,2026-07-14,Microsoft
vested,NVDA,NASDAQ,12.5,121.50,USD,,,NVIDIA
```

| Column | Required | Rules |
|---|---|---|
| `broker` | yes | `zerodha`, `indmoney`, `vested` |
| `symbol` | yes | Exchange ticker; letters, digits, `& . -` (e.g. `M&M`, `BRK.B`) |
| `exchange` | yes | `NSE`, `BSE`, `NASDAQ`, `NYSE`. Zerodha: NSE/BSE only. Vested: US only. INDmoney: either |
| `quantity` | yes | > 0. Whole shares for NSE/BSE; up to 6 decimals for US |
| `average_price` | yes | ≥ 0, in the stock's currency (₹ for NSE/BSE, $ for US), no currency symbol, ≤ 4 decimals. `1,612.40` is accepted |
| `currency` | yes | `INR` or `USD`; must match the exchange (NSE/BSE → INR, US → USD) |
| `exchange_rate` | yes for INR | Units of `currency` per 1 USD when bought, e.g. `84.10` (INR: 20–500, ≤ 6 decimals). USD: `1` or blank. Stored as `holdings.fx_rate` |
| `first_bought_on` | no | `YYYY-MM-DD`, not in the future |
| `name` | no | Company name, used when the stock isn't in `instruments` yet |

Header names are exact (any order, any case). Unknown columns are rejected, so an unconverted broker export
fails with a clear message instead of importing garbage. One row per broker per stock; blank lines are ignored.
Max 1 MB / 5,000 rows. **Any error rejects the whole file**; the page lists every problem by line and column.

## What an import does

Each broker in the file is a **complete snapshot** of that broker's holdings. Brokers not in the file are untouched.

| Compared with the database | Holdings | Trade recorded (`source = upload_inferred`) |
|---|---|---|
| New stock | lot added | BUY all, at the file's average, dated `first_bought_on` (or today) |
| More shares | lot updated | BUY the difference at the implied price `(new_qty·new_avg − old_qty·old_avg) / Δqty`, marked estimate |
| Fewer shares | lot updated | SELL the difference at the latest quote (or the old average), marked estimate |
| Missing from file | lot deleted | SELL all (untick "Treat stocks missing from the file as sold" to keep the lot) |
| Same quantity, new average | lot updated | none (e.g. a corporate action) |

- The **first import for a broker is a baseline**: trades are recorded as the opening portfolio, with no
  "why did you buy?" prompts. Later imports create a `sync_events` row per trade (the Inbox prompts).
- If the user has no connection for that broker, a `manual_upload` connection is created; otherwise
  `last_synced_at` is updated (an API connection keeps its method).
- Each broker in the file gets an `uploads` row (sharing a `batch_id`) holding the parsed rows and the diff.

## API

| Method | Path | Body → response |
|---|---|---|
| GET | `/api/imports/template.csv` | the template |
| POST | `/api/imports/preview` | `{ file_name, csv, missing_as_sold }` → `422 { errors[] }` or `200 { brokers[{ broker, baseline, changes[], summary }], preview_token }`. Writes nothing |
| POST | `/api/imports/commit` | same body + `preview_token` → `200 { batch_id, brokers[{ trades, prompts }] }`; `409` if holdings changed since the preview; `400` without a token |
| GET | `/api/imports` | last 20 imports |
| GET | `/api/holdings` | current lots |

## Profiles

| Method | Path | Body → response |
|---|---|---|
| GET | `/api/profiles` | `{ profiles[{ id, name, created_at }], current }`: names only, never another profile's data. `current` is the cookie's profile, or `null` |
| POST | `/api/profiles` | `{ name }` → `201 { profile }` and selects it (sets the cookie). Names are 1–40 characters and unique (case-insensitive) → `409` if taken. Max 50 profiles |
| POST | `/api/profiles/select` | `{ id }` → sets the cookie; `404` unknown profile |
| POST | `/api/profiles/rename` | `{ id, name }` → `{ profile }` |
| POST | `/api/profiles/delete` | `{ id }` → deletes the profile **and all its data** (every user table cascades); clears the cookie if it was selected |
| POST | `/api/profiles/leave` | clears the cookie |

## Hub data and notes

The web app (`/mock/index.html` through this server) reads everything from these endpoints; it has no mock data in this mode.

| Method | Path | Body → response |
|---|---|---|
| GET | `/api/hub` | `{ user, connections, holdings, trades, instruments, prices{SYM: {candles[{date, close}]}}, quotes, dashboard{hidden, watchlist}, notes, fx, market_data }`, in the same shape as `ui-mock/data.js`. Up to 1,900 closes (~7.5 years) per stock. Holdings include `fx_rate` (from the import). `fx.USDINR` is the profile's latest imported INR rate (`source: "import"`), else the latest `fx_rates` row, else `FX_USDINR` (default 88.4) |
| POST | `/api/notes` | `{ symbol, exchange?, kind, stance, intent?, body, url?, anchor?: { date, price } }` → `201 { note }`. `intent`: buy, sell, fyi (or omitted). `kind`: text, link, screenshot, voice (screenshot/voice store the caption/transcript; no file upload yet). `stance`: strengthens, weakens, neutral. `422` invalid, `404` symbol not in `instruments` |
| POST | `/api/dashboard/add` | `{ symbol }` → puts a stock already in the database (e.g. a holding) on the Hub. Holdings are **not** on the Hub until added. `404` unknown symbol. Remove with `/api/market/untrack` |
| POST | `/api/notes/update` | `{ id, body?, intent?, stance? }` → `200 { note }` (only the fields sent change; `intent: null` clears it). `422` invalid, `404` not the user's note |
| POST | `/api/notes/delete` | `{ id }` → `200`, or `404` if it isn't the user's note |

Notes are stored with `thesis_id = NULL`; theses aren't in the database yet.

## Market data (Tiingo)

Set `TIINGO_API_KEY` to enable it; without the key these endpoints return `503` and the page says how to set it up.
The key is sent to Tiingo as `Authorization: Token …` and never reaches the browser.

| Method | Path | Body → response |
|---|---|---|
| GET | `/api/market/status` | `{ configured }` |
| GET | `/api/market/search?q=` | `{ results[{ ticker, name, asset_type }] }`: active US stocks and ETFs (Tiingo search, beta), cached 10 min |
| POST | `/api/market/track` | `{ ticker, years }`: fetches meta + daily bars (first time: `years` of history, 1–10, default 2; later only new days, with a 5-day overlap for corrections, or a backfill from `years` ago when that's earlier than the stored history), upserts `instruments`, `price_candles` (`source = 'tiingo'`) and `quotes`, and adds a `watchlist` row to `dashboard_items`. `404` unknown ticker or no data, `422` non-US exchange, `429` rate limited |
| POST | `/api/market/refresh` | `{ ticker?, years? }`: one ticker, or every tracked one (max 25, one at a time; stops on `429`). With `years`, also backfills older history (the Hub's **Load N years** button). Also fetches today's price from Tiingo IEX when the day's end-of-day bar isn't out yet: stored as a provisional candle (`source = 'tiingo_iex'`, replaced by the official bar later); the result has `intraday: { date, price, as_of, market_closed }` or `intraday_error` |
| POST | `/api/market/untrack` | `{ ticker }`: removes the Hub watchlist row; price history is kept |
| GET | `/api/market/tracked` | Hub stocks (watchlist or held) that have Tiingo data: quote, last 420 closes, `stored { days, first, fetched_at }`. The Hub loads this |

Tiingo `exchangeCode` maps to `NASDAQ`, `NYSE`, `NYSEARCA`, `NYSEMKT` (NYSE American) or `BATS` (Cboe). Anything else is refused.
Quotes are the latest close, timestamped 16:00 New York time.

The preview is stateless: commit re-sends the file and re-computes the diff in one transaction (holdings rows
locked). The token is a hash of the file and the holdings it was compared against, so the user always
confirms exactly what gets written.
