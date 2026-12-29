# Investor Buddy

Records **why** you bought each stock and checks that reason over time, across Zerodha (Kite), INDmoney and Vested.

| Folder | What it is |
|---|---|
| `ui-mock/` | Clickable web UI mock (plain HTML/JS, in-memory mock data). Open `ui-mock/index.html`. See `ui-mock/README.md` |
| `ui-mock-mobile/` | Earlier mobile mock |
| `db/` | PostgreSQL schema (`db/schema.sql`). See `db/README.md` |
| `server/` | Backend: portfolio CSV import and Tiingo market data into PostgreSQL, with upload and market-data pages. See `server/README.md` |

## Profiles

Investor Buddy has **profiles**, like YouTube or Netflix: pick who is using it, and every page (Hub, Notes, Import, Market data)
shows only that profile's holdings, imports, tracked stocks, notes and Hub. There is no password or sign-in yet.

- The first time you open any page, **Who's using Investor Buddy?** asks you to pick a profile or create one (**＋ Add profile**).
- The current profile is shown at the top of the Hub sidebar and on the Import and Market data pages. Click it, or **Switch**, to change profile.
- **Manage profiles** on that screen renames or deletes profiles. Deleting a profile deletes all of its data.
- The browser remembers the profile (a cookie), so it stays selected after a restart. Another browser can use a different profile at the same time.
- Stock prices fetched from Tiingo are shared, since they're the same for everyone. Which stocks are on a Hub is per profile.

Data from before profiles existed belongs to the profile named **Dev user**. Rename it in **Manage profiles**.

## Import your portfolio from a CSV

### 1. One-time setup

You need **Node.js 20+** and **PostgreSQL 15+**.

```sh
# PostgreSQL on macOS (Homebrew). postgresql@16 is keg-only, so add its bin to PATH.
brew install postgresql@16
brew services start postgresql@16
export PATH="$(brew --prefix postgresql@16)/bin:$PATH"
createdb investor_buddy

# or with Docker instead:
# docker run -d --name ib-pg -e POSTGRES_PASSWORD=dev -p 5432:5432 postgres:16
# export DATABASE_URL=postgres://postgres:dev@localhost:5432/postgres
```

```sh
cd server
npm install
export DATABASE_URL=postgres://localhost:5432/investor_buddy   # skip if you set it for Docker above
npm run db:init                                                 # creates the tables (schema "ib")
```

### 2. Start the server

```sh
cd server
export DATABASE_URL=postgres://localhost:5432/investor_buddy
npm start
```

Open **http://localhost:8080**. (Use `PORT=3000 npm start` for another port.)

### 3. Prepare the CSV

1. On the import page click **Download template** (`investor_buddy_portfolio_template.csv`).
2. Download your holdings from each broker (Kite, INDmoney, Vested) as a spreadsheet/CSV.
3. Copy each stock into the template, one row per stock per broker:

   ```csv
   broker,symbol,exchange,quantity,average_price,currency,exchange_rate,first_bought_on,name
   zerodha,HDFCBANK,NSE,40,1612.40,INR,84.10,2025-10-27,HDFC Bank
   zerodha,TITAN,NSE,15,3280,INR,85.60,,Titan Company
   indmoney,MSFT,NASDAQ,2,438.00,USD,1,2026-07-14,Microsoft
   vested,NVDA,NASDAQ,12.5,121.50,USD,1,,NVIDIA
   ```

   - `broker`: `zerodha`, `indmoney` or `vested`
   - `symbol`: the exchange ticker (e.g. `HDFCBANK`, `M&M`, `MSFT`, `BRK.B`)
   - `exchange`: `NSE`, `BSE`, `NASDAQ` or `NYSE` (Zerodha → NSE/BSE, Vested → US, INDmoney → either)
   - `quantity`: shares held (whole shares for Indian stocks; fractions allowed for US)
   - `average_price`: your average buy price per share, ₹ for Indian and $ for US stocks, **without** the currency symbol
   - `currency`: the currency of `average_price`: `INR` for NSE/BSE stocks, `USD` for US stocks
   - `exchange_rate`: **rupees per 1 US dollar** when you bought (e.g. `84.10`), used to show your totals in dollars.
     For `USD` rows use `1` or leave it blank. A rate below 1 (dollars per rupee) is rejected with a hint.
   - `first_bought_on` *(optional)*: `YYYY-MM-DD`
   - `name` *(optional)*: company name

4. Save as **CSV** (in Excel/Sheets: *File → Save as / Download → CSV*).

**Include every stock you hold at a broker.** Each broker in the file is treated as your complete holdings
there: a stock you leave out is recorded as **sold** (untick *Treat stocks missing from the file as sold* to
avoid that). Brokers you leave out of the file are not touched, so you can import one broker at a time.

### 4. Upload

1. Choose or drop the CSV on the page.
2. If something is wrong, the page lists each problem by line and column and **nothing is imported**. Fix the file and upload it again.
3. Otherwise review **Check the changes**: for each broker, which stocks are new, bought more, sold some, sold, or unchanged, and the trade that will be recorded (`est.` = price estimated).
4. Click **Import**. The holdings table at the bottom shows what is now in the database.

The first import for a broker is your opening portfolio. When you import again later (e.g. monthly),
only the differences are recorded as buys/sells, and each one becomes a "why did you buy/sell?" prompt.
Importing the same file twice changes nothing.

Files in the older format (without `currency` and `exchange_rate`) are rejected with "missing column(s)". Add the two columns.

**Importing doesn't put stocks on the Hub.** Only stocks you add appear there: click **＋ Add stock** on the Hub and pick from
**Your holdings**, or add a new US stock on Market data.

**Invested and Current value** on the Hub are in **US dollars** and cover all your holdings, whether or not they're on the Hub:
- **Invested**: each holding's cost converted at the `exchange_rate` from your import (USD holdings as they are).
- **Current value**: today's price × shares, with rupee holdings converted at your latest imported rate. A holding with
  no live price (NSE/BSE: Tiingo covers only US stocks) counts at its cost, and the Hub names it.

## Pull live stock prices from Tiingo

Track US stocks and ETFs with real end-of-day prices from [Tiingo](https://www.tiingo.com/documentation/general/overview).
They're saved in PostgreSQL and show up as cards on the Hub.

### 1. Get a Tiingo API key

Sign up at tiingo.com (the free plan works), then copy your token from **Account → API**.
Keep it private: don't commit it or paste it into the browser.

### 2. Start the server with the key

```sh
cd server
export DATABASE_URL=postgres://localhost:5432/investor_buddy
export TIINGO_API_KEY=<your Tiingo token>
npm start
```

**Created the tables with an older version?** Update them once (keeps your data, safe to re-run):

```sh
npm run db:migrate
```

This applies `db/migrations/*.sql` (001: market data, 002: notes). The server prints a hint at startup when one is missing.

### 3. Add stocks

1. Open **http://localhost:8080/market.html**, or click **📈 Market data** on the Hub.
2. Type a ticker or company name (e.g. `AAPL` or `Apple`). Results appear when you stop typing; press Enter to search now.
3. Choose how much history to pull the first time (1, 2, 5 or 10 years; default 5, which covers every chart range), then click **＋ Add**.
   If search doesn't list a ticker you know, type it exactly and use **Add this ticker directly**.
4. The stock appears under **Tracked stocks**, with its last close, day change, a 6-month mini chart and the stored history.

### 4. See them on the Hub

Open **http://localhost:8080/mock/index.html#/home**. Through the server the Hub shows **only your data from PostgreSQL**, with no mock data.
Stocks you add on Market data go on the Hub, and so do holdings you add with **＋ Add stock**. Imported holdings that you haven't
added stay off it, but still count in the totals. Until something is on the Hub it says "Your Hub is empty", with the next step.
The sidebar shows **DATABASE**; **↻ Reload from database** fetches it again.

A stock on the Hub that you also hold shows your position, with real prices. NSE/BSE holdings show "No prices stored" (Tiingo is US only).
**✕** on a card takes it off the Hub. Your holding and notes stay.

> Opened as a file or on GitHub Pages, `ui-mock/index.html` is the self-contained mock (marked **MOCK DATA**) and nothing is saved.

**Chart time range.** Every chart has its own range control: each Hub card and the stock page. Pick **1M, 2M, 6M, 1Y, 3Y or 5Y**,
or **Custom** to enter a from and to date and click **Apply**. Changing one chart leaves the others as they are
(Hub cards start at 6M, stock pages at 1Y). Ranges count back from the latest close. Long ranges label the x-axis by month and year.
If a stock has less history stored than its chart's range needs, a line above that chart says so, with **Load N years from Tiingo** to fetch the older prices.

**Notes are saved to the database.** A note added on the Hub or a stock page (the quick box, a point clicked on the chart, or
**More…** for link and voice notes) is written to the `notes` table, including the date and price for notes pinned to the chart.
They're there after a reload and on the **Notes** page.
When you pin a note on a chart, choose what it's about: **Buy**, **Sell** or **FYI** (the default). The note's dot on the chart is
green for Buy, red for Sell and blue for FYI, and the note shows a Buy / Sell / FYI tag on the right in the stock's Notes tab and on the Notes page.
The strengthens / weakens tag shows only when a note has one (neutral notes show none).

**Edit or delete a note from the chart.** Click a note's dot: the bubble opens with that note, so you can change its text or its
Buy / Sell / FYI type and click **Save changes**, or **Delete** it. If a day has several notes, the bubble lists them with **Edit**
for each and **＋ Add a note here** for a new one. Changes are saved to the database.
Each note in the stock page's **Notes** tab, and on the **Notes** page, also has **✎ Edit**. It opens the same fields in place
(text, Buy / Sell / FYI, stance), with **Save changes**, **Cancel** and **Delete**. If saving fails, the note is removed again and a message says why.
Theses, triggers and the Inbox are not stored in the database yet; changes to them last until you reload.

### 5. Keep prices up to date

- **↻ Refresh** on a row, or **↻ Refresh all**, fetches only the days since the last fetch.
- Tiingo publishes US closing prices around 5:30 PM New York time (about 4 AM IST).
- **Today's price:** while the day's close isn't published yet, a refresh also fetches today's latest price from Tiingo IEX (from the 9:30 AM New York open). It's saved as a provisional day and shown as "today, 2:31 PM ET" on the Hub and Market data, and used for Current value. The next refresh after the official close replaces it.
- **Remove**, or ✕ on the Hub card, takes the stock off your Hub. Its price history stays in the database, and adding it again is quick.

**Limits:**
- Tiingo covers **US-listed** stocks and ETFs only: NASDAQ, NYSE, NYSE Arca, NYSE American and Cboe. NSE/BSE, OTC and other non-US tickers are refused with a message.
- The free plan limits requests per hour. Each add or refresh uses 3 requests per stock (details, daily prices, today's price), and search results are cached for 10 minutes.
  If you hit the limit, the page says so; wait and try again.
- Prices are end of day, not intraday.

### Troubleshooting

When the server starts it prints the database it's using (password hidden), whether a Tiingo key is set, and "Database OK." or what to fix.

| Message | Fix |
|---|---|
| *Database login failed: DATABASE_URL has no password or a wrong one* (older versions: `client password must be a string`) | Put the password in the URL: `postgres://USER:PASSWORD@localhost:5432/DBNAME`. URL-encode special characters (`@` → `%40`, `#` → `%23`, `/` → `%2F`), or `export PGPASSWORD=…`. Docker example: `postgres://postgres:dev@localhost:5432/postgres` |
| *Cannot reach PostgreSQL* | Start Postgres (`brew services start postgresql@16`, or `docker start ib-pg`) and check host/port |
| *Database tables are missing* | `npm run db:init` |
| *Database schema is out of date* / *Notes need a schema update* | `npm run db:migrate` |
| *Tiingo is not configured* | Restart the server with `TIINGO_API_KEY` set **in the same terminal** |


```sh
cd server
npm test                                          # CSV rules + Tiingo client (fake Tiingo, no key needed)
TEST_DATABASE_URL=postgres://localhost:5432/ib_test npm test   # + database/API tests
```

`TEST_DATABASE_URL` must be a **throwaway** database: the tests drop and recreate schema `ib` in it
(`createdb ib_test` first). The tests never call the real Tiingo API.

> Sign-in is not built yet: anyone who can open the server can pick any profile. Don't expose it to the internet.
