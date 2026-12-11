# Investor Buddy — UI mock (v1 on Zerodha)

Clickable mobile mock of the v1 plan in `../from_antriksh.pdf`. No build step: open `index.html` in a browser.
Actions (confirm a trigger, record a decision, add a note…) change in-memory data; **Reset mock data** restores it.

## Screens → plan items

| Screen | Route | Plan items |
|---|---|---|
| Sign in with Zerodha | `#/login` | #1 (Kite owns the account) |
| Portfolio: holdings + thesis status, sync banner, fired-trigger banner | `#/home` | #1 |
| Capture the why: text/voice → AI thesis draft → suggested triggers | `#/capture/:syncEventId` | #1, #2, #7 |
| Stock record: Thesis / Notes / Triggers / History tabs, Open in Kite | `#/stock/:symbol` | #1, #2, #3, #8 |
| Add note (text, link, screenshot, voice; strengthens/weakens) → AI trigger suggestion | `#/note/:symbol` | #3, #7 |
| New trigger (price, % move, target, time, event) | `#/new-trigger/:symbol` | #5a–#5d, #9 |
| What-changed brief | `#/brief/:symbol` | #4 |
| Triggers (Proposed / Active / Fired) | `#/triggers` | #5, #6, #7 |
| Inbox of fired triggers | `#/inbox` | #6 |
| Review card: thesis, notes since, brief, decision (hold / revise / plan to sell / snooze) | `#/review/:eventId` | #4, #6 |
| Account: Kite session, sync, data feed, notifications, "never does" list | `#/account` | #6, #10, F1–F3 |

## Backend contract (draft)

`data.js` holds the mock data. Each top-level key is shaped like the response of an endpoint, and `app.js` notes the call each action stands in for.

| Data | Endpoint | Owner |
|---|---|---|
| `user` | `GET /me` | Kite session + Investor Buddy |
| `holdings` | `GET /holdings` (synced from Kite `/portfolio/holdings`) | Kite |
| `sync_events` | `POST /sync`, `GET /sync/events?status=pending` | Investor Buddy |
| `theses` | `GET/POST /theses`, `POST /theses/draft` (AI), `PATCH /theses/:id` | Investor Buddy |
| `notes` | `GET/POST /theses/:id/notes` (returns optional AI trigger proposal) | Investor Buddy |
| `triggers` | `GET/POST /triggers`, `POST /triggers/:id/confirm`, `DELETE /triggers/:id` | price types → Kite Alerts API; time → scheduler; event → licensed feed |
| `trigger_events` | `GET /inbox`, `POST /trigger-events/:id/decision` | Investor Buddy |
| `briefs` | `POST /theses/:id/briefs` (AI) | Investor Buddy |
| `decisions` | `GET /theses/:id/decisions` | Investor Buddy |

Rules shown in the UI:
- No Kite market data (live prices, charts) is shown. Only the user's own holdings (quantity, average price), and "Open in Kite" for everything else.
- Triggers only notify. Nothing places orders, and the app gives no recommendations.
- AI-proposed triggers stay `proposed` until the user confirms them.
- Price, % move and target triggers are created as Kite alerts named `IB·<thesis_id>·<trigger_id>`, so alert history can be matched back to a thesis.

News headlines in the briefs are marked `[Sample]` and are not real.
