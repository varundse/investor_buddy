# Investor Buddy — web UI mock

Clickable desktop web mock of the v1 plan in `../from_antriksh.pdf`, extended to three brokers and US stocks.
No build step: open `index.html` in a browser. Actions change in-memory data; **Reset mock data** (sidebar) restores it.
The earlier mobile mock is kept in `../ui-mock-mobile/`.

## Changes from the plan

1. **Charts on the dashboard.** Kite Connect market data can't be redisplayed, so prices, charts and USD/INR
   come from a **separately licensed market-data feed** (India + US). `prices.js` mocks it.
2. **Three brokers.**

   | Broker | How holdings get in | Markets | Price triggers |
   |---|---|---|---|
   | Zerodha | Kite Connect API (OAuth; session ends 6 AM) | NSE, BSE | Kite alerts (Alerts API) |
   | INDmoney | INDmoney API (read-only consent) | US | Investor Buddy price watch |
   | Vested | **Manual CSV upload**, diffed against the last upload | US | Investor Buddy price watch |

3. **US stocks have every feature:** thesis, notes, AI triggers, briefs, review. Kite alerts only cover Indian
   exchanges, so US price triggers run on a **Investor Buddy price watch** (backend polls the licensed feed).
4. **Own sign-in.** A Vested-only user has no Zerodha login, so Investor Buddy has its own sign-in (Google/email) and
   brokers are connected afterwards.
5. **One thesis per stock across brokers.** A stock held at two brokers (MSFT: Vested + INDmoney) has one thesis;
   Position shows each broker's lot and a weighted average.
6. **Currency.** Each stock shows its own currency; dashboard totals are in INR at the stated USD/INR rate.

7. **Dashboard membership.** Holdings appear automatically; ✕ on a card hides it (still synced, still in totals,
   restorable from the *Hidden* filter). **＋ Add stock** searches India + US and adds any stock as a *watchlist*
   card, so you can take notes and write a thesis before buying. Both have Undo.
8. **Notes are one click away.** Click any point on any chart (dashboard cards included) to open a thought bubble;
   the note is pinned to that day and price (`anchor: { date, price }`) and shows as a dot on every chart of that
   stock. Cards also have **+ Note**, and the stock page has an inline note box under the chart. Notes belong to the
   stock, so they work before a thesis exists and join the thesis when one is written.

## Screens

| Screen | Route |
|---|---|
| Sign in (Google / email) | `#/login` |
| **Hub**: Invested, Current value, Triggers fired; filters (attention, market, broker); two-column chart grid / table | `#/home` |
| Capture the why: new buy (3 steps), added shares, or sold (closes the thesis if fully sold) | `#/capture/:syncEventId` |
| Stock record: chart, Thesis / Notes / Triggers / History, per-broker position, "Open in <broker>" | `#/stock/:symbol` |
| **Notes**: every note per stock, newest first; stock list ordered by latest note; search; quick add | `#/notes`, `#/notes/:symbol` |
| What-changed brief | `#/brief/:symbol` |
| Triggers table | `#/triggers` |
| **Inbox**: new trades waiting for a "why", Vested upload reminder, fired triggers; review | `#/inbox`, `#/review/:eventId` |
| **Brokers**: status, sync, upload, connect, disconnect | `#/brokers` |
| **Connect** an API broker | `#/connect/zerodha`, `#/connect/indmoney` |
| **Vested upload**: template download, CSV pick (parsed in the browser), column mapping, diff, import | `#/upload/vested` |
| Account: sign-in, data sources, notifications | `#/account` |

## Vested upload rules (mocked in `app.js`)

- Needs three columns: symbol, quantity, average cost (USD). Columns are auto-detected from headers (`Symbol`/`Ticker`, `Qty`/`Quantity`/`Units`/`Shares`, `Avg`/`Average`/`Cost`), and the user can change the mapping.
- Diff against the current Vested lots: **new stock** → BUY; **more shares** → BUY of the difference at an implied price `(new_qty·new_avg − old_qty·old_avg) / Δqty`; **fewer shares** → SELL; **missing from file** → SELL (user can untick "Treat as sold").
- Every change becomes a `sync_event`, the same as an API sync, so the "why" flow is identical.
- Upload is "due" after `stale_after_days` (14); the dashboard and sidebar nag.

## Backend contract (draft)

`data.js` and `prices.js` hold the mock data shaped like endpoint responses; `app.js` notes the call behind each action.

| Data | Endpoint | Source |
|---|---|---|
| `user` | `GET /me`, `POST /auth/google`, `POST /auth/email` | Investor Buddy |
| `connections` | `GET /connections`, `POST /connections/:broker/callback`, `POST /connections/:broker/sync`, `DELETE /connections/:broker` | Zerodha / INDmoney APIs |
| uploads | `POST /uploads/:broker/preview` (returns mapping + diff), `POST /uploads/:broker/commit` | Vested CSV |
| `holdings` | `GET /holdings` — one row per broker lot (`broker`, `currency`, `exchange`) | Brokers |
| positions | `GET /positions` — lots grouped per stock, weighted average | Investor Buddy |
| `prices`, `quotes` | `GET /prices/:symbol`, `GET /quotes?symbols=` | Licensed market-data feed |
| `fx` | `GET /fx` → `{ USDINR }` | Licensed feed |
| `sync_events` | `POST /sync`, `GET /sync/events?status=pending` (`source: api | upload`) | Investor Buddy |
| `theses`, `decisions` | as before; decisions add `added`, `trimmed`, `sold` | Investor Buddy |
| `notes` | `GET /notes?symbol=`, `POST /notes { symbol, kind, stance, body, url?, anchor? }` — thesis_id optional | Investor Buddy |
| `trades` | `GET /trades?symbol=` — executed buys/sells (broker APIs; Vested inferred from upload diffs, sells priced from the feed). Notes show a **Bought/Sold** tag (total qty, weighted avg price, broker) when the same stock traded on the day the note was written | Brokers |
| `dashboard` | `GET /dashboard`, `PUT /dashboard { hidden: [symbol], watchlist: [{ symbol, added_at }] }` | Investor Buddy |
| `instruments` | `GET /instruments?q=` (Add stock search) | Licensed feed |
| `triggers` | as before; `runs_on`: `kite_alert` (NSE/BSE + Zerodha connected), `price_watch` (everything else), `scheduler`, `event_feed` | Kite / Investor Buddy |
| `trigger_events`, `briefs` | as before | Investor Buddy |

Not verified: what INDmoney's API actually exposes for US holdings and what Vested's export columns are called. The mock assumes read-only US holdings via API and handles any CSV with the three columns.

News headlines in briefs are marked `[Sample]` and are not real.
