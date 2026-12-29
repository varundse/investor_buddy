// Market data: Tiingo client (fake fetch) + track/refresh/untrack through the HTTP API against real PostgreSQL.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { createPool } from '../src/db.js';
import { createServer } from '../src/server.js';
import { createTiingo, mapExchange } from '../src/tiingo.js';

// ---- fake Tiingo ----------------------------------------------------------
const META = {
  aapl: { ticker: 'AAPL', name: 'Apple Inc', exchangeCode: 'NASDAQ', startDate: '1980-12-12', endDate: '2026-12-18' },
  spy: { ticker: 'SPY', name: 'SPDR S&P 500 ETF Trust', exchangeCode: 'NYSE ARCA', startDate: '1993-01-29', endDate: '2026-12-18' },
  '600519': { ticker: '600519', name: 'Kweichow Moutai', exchangeCode: 'SHG', startDate: '2001-08-27', endDate: '2026-12-18' },
  newco: { ticker: 'NEWCO', name: 'Newly listed', exchangeCode: 'NYSE', startDate: null, endDate: null },
};
let lastDay = '2026-12-18';
let iex = null; // what GET /iex/<ticker> returns: null -> [], 'error' -> HTTP 500, else that row
const calls = [];
function bars(ticker, from, to) {
  const out = []; let px = ticker === 'aapl' ? 180 : 450;
  for (let d = new Date(from + 'T00:00:00Z'); d <= new Date(to + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
    if ([0, 6].includes(d.getUTCDay())) continue;
    px = Math.round((px * (1 + Math.sin(d.getTime() / 8.64e7 / 7) * 0.004)) * 100) / 100;
    out.push({ date: d.toISOString().slice(0, 10) + 'T00:00:00.000Z', open: px - 1, high: px + 1, low: px - 2, close: px, volume: 1_000_000, adjClose: px * 0.99, adjOpen: 0, adjHigh: 0, adjLow: 0, adjVolume: 0, divCash: 0, splitFactor: 1 });
  }
  return out;
}
async function fakeFetch(url, opts) {
  const u = new URL(url);
  calls.push({ path: u.pathname, params: Object.fromEntries(u.searchParams), auth: opts.headers.Authorization });
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (opts.headers.Authorization !== 'Token test-key') return json({ detail: 'Invalid token.' }, 401);
  if (u.pathname === '/tiingo/utilities/search') {
    return json([
      { ticker: 'aapl', name: 'Apple Inc', assetType: 'Stock', isActive: true },
      { ticker: 'apld', name: 'Applied Digital', assetType: 'Stock', isActive: true },
      { ticker: 'aaplx', name: 'Old Apple fund', assetType: 'Mutual Fund', isActive: true },
      { ticker: 'apdead', name: 'Delisted', assetType: 'Stock', isActive: false },
    ]);
  }
  const im = u.pathname.match(/^\/iex\/([^/]+)$/);
  if (im) return iex === 'error' ? json({ detail: 'IEX is down' }, 500) : json(iex && META[im[1]] ? [{ ticker: im[1], ...iex }] : []);
  const m = u.pathname.match(/^\/tiingo\/daily\/([^/]+)(\/prices)?$/);
  if (!m || !META[m[1]]) return json({ detail: 'Not found.' }, 404);
  if (!m[2]) return json(META[m[1]]);
  return json(bars(m[1], u.searchParams.get('startDate'), lastDay));
}

// ---- unit: client --------------------------------------------------------
test('client: token header, lowercase path, search filtering + cache, error mapping', async () => {
  calls.length = 0;
  const t = createTiingo({ apiKey: 'test-key', fetchImpl: fakeFetch });
  const res = await t.search('app');
  assert.deepEqual(res.map((r) => r.ticker), ['AAPL', 'APLD']); // mutual fund + delisted dropped, uppercased
  await t.search('APP'); // cached (case-insensitive)
  assert.equal(calls.filter((c) => c.path.includes('search')).length, 1);
  await t.meta('AAPL');
  assert.equal(calls.at(-1).path, '/tiingo/daily/aapl');
  assert.equal(calls.at(-1).auth, 'Token test-key');
  await assert.rejects(t.meta('../etc'), { status: 400 });
  await assert.rejects(t.meta('ZZZZ'), { status: 404, message: 'Ticker not found on Tiingo.' });
  await assert.rejects(createTiingo({ apiKey: 'bad', fetchImpl: fakeFetch }).meta('AAPL'), { status: 502, message: /rejected the API key/ });
  await assert.rejects(createTiingo({ apiKey: '' }).meta('AAPL'), { status: 503 });
  assert.deepEqual(['NASDAQ', 'NYSE', 'NYSE ARCA', 'NYSE MKT', 'BATS', 'OTC', 'SHG'].map(mapExchange), ['NASDAQ', 'NYSE', 'NYSEARCA', 'NYSEMKT', 'BATS', null, null]);
});

// ---- integration -----------------------------------------------------------
const URL_ = process.env.TEST_DATABASE_URL;
const skip = !URL_ && 'TEST_DATABASE_URL not set';
let pool, server, base, noKeyServer, noKeyBase;
before(async () => {
  if (skip) return;
  const c = new pg.Client({ connectionString: URL_ });
  await c.connect();
  await c.query('DROP SCHEMA IF EXISTS ib CASCADE');
  await c.query(await readFile(new URL('../../db/schema.sql', import.meta.url), 'utf8'));
  await c.end();
  pool = createPool(URL_);
  server = createServer({ pool, tiingo: createTiingo({ apiKey: 'test-key', fetchImpl: fakeFetch }), devUserEmail: 'mkt@example.com' });
  noKeyServer = createServer({ pool, tiingo: createTiingo({ apiKey: '' }), devUserEmail: 'mkt@example.com' });
  await new Promise((r) => server.listen(0, r));
  await new Promise((r) => noKeyServer.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  noKeyBase = `http://localhost:${noKeyServer.address().port}`;
});
after(async () => { if (skip) return; server.close(); noKeyServer.close(); await pool.end(); });
const post = async (b, path, body) => { const r = await fetch(b + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, data: await r.json() }; };
const get = async (b, path) => { const r = await fetch(b + path); return { status: r.status, data: await r.json() }; };
const q = (sql, a) => pool.query(sql, a).then((r) => r.rows);

test('without TIINGO_API_KEY: status says so, search/track return 503', { skip }, async () => {
  assert.deepEqual((await get(noKeyBase, '/api/market/status')).data.configured, false);
  assert.equal((await get(noKeyBase, '/api/market/search?q=app')).status, 503);
  assert.equal((await post(noKeyBase, '/api/market/track', { ticker: 'AAPL' })).status, 503);
});

test('track AAPL: history saved with OHLCV, quote set, on the Hub', { skip }, async () => {
  calls.length = 0;
  const { status, data } = await post(base, '/api/market/track', { ticker: 'aapl', years: 1 });
  assert.equal(status, 200, JSON.stringify(data));
  assert.equal(data.symbol, 'AAPL');
  assert.equal(data.exchange, 'NASDAQ');
  assert.equal(data.last_date, '2026-12-18');
  assert.ok(data.candles > 240 && data.candles < 270, `~1 year of weekdays, got ${data.candles}`);
  const start = calls.find((c) => c.path.endsWith('/prices')).params.startDate;
  assert.ok(start >= '2025-12-01' && start <= '2025-12-31', start);
  const [row] = await q(`SELECT c.open, c.high, c.low, c.close, c.adj_close, c.volume, c.source FROM ib.price_candles c JOIN ib.instruments i ON i.id = c.instrument_id WHERE i.symbol = 'AAPL' AND c.trade_date = '2026-12-18'`);
  assert.equal(row.source, 'tiingo'); assert.equal(Number(row.volume), 1_000_000); assert.ok(Number(row.adj_close) < Number(row.close));
  const [qt] = await q(`SELECT q.ltp, q.prev_close, to_char(q.as_of AT TIME ZONE 'America/New_York', 'YYYY-MM-DD HH24:MI') AS at FROM ib.quotes q JOIN ib.instruments i ON i.id = q.instrument_id WHERE i.symbol = 'AAPL'`);
  assert.equal(qt.at, '2026-12-18 16:00');
  assert.equal(Number(qt.ltp), Number(row.close));
  const t = (await get(base, '/api/market/tracked')).data.tracked;
  assert.deepEqual(t.map((x) => [x.symbol, x.watchlist, x.currency]), [['AAPL', true, 'USD']]);
  assert.equal(t[0].candles.at(-1).date, '2026-12-18');
  assert.ok(t[0].candles[0].date < t[0].candles.at(-1).date, 'candles ascending');
  assert.equal(t[0].ltp, Number(row.close));
});

test('refresh fetches only recent days and does not duplicate', { skip }, async () => {
  const before = (await q(`SELECT count(*)::int n FROM ib.price_candles`))[0].n;
  lastDay = '2026-12-21'; // one new trading day (Mon)
  calls.length = 0;
  const { data } = await post(base, '/api/market/refresh', {});
  assert.equal(data.results.length, 1);
  assert.equal(data.results[0].ok, true);
  assert.equal(data.results[0].last_date, '2026-12-21');
  assert.equal(calls.find((c) => c.path.endsWith('/prices')).params.startDate, '2026-12-13'); // last stored - 5 days
  assert.equal((await q(`SELECT count(*)::int n FROM ib.price_candles`))[0].n, before + 1);
});

test('refresh during market hours stores today as a provisional candle; the official close replaces it', { skip }, async () => {
  const candle = async (d) => (await q(`SELECT c.close::float AS close, c.source FROM ib.price_candles c JOIN ib.instruments i ON i.id = c.instrument_id WHERE i.symbol = 'AAPL' AND c.trade_date = $1`, [d]))[0];
  const quote = async () => (await q(`SELECT q.ltp::float AS ltp, q.prev_close::float AS prev, to_char(q.as_of AT TIME ZONE 'America/New_York', 'YYYY-MM-DD HH24:MI') AS at FROM ib.quotes q JOIN ib.instruments i ON i.id = q.instrument_id WHERE i.symbol = 'AAPL'`))[0];
  const mon = await candle('2026-12-21');

  // Tue 2:31 PM New York: end-of-day data still ends Monday -> today's IEX price is used
  iex = { timestamp: '2026-12-22T14:31:00-05:00', tngoLast: 190.5, last: 190.4, open: 189, high: 191, low: 188, volume: 12345, prevClose: mon.close };
  calls.length = 0;
  let r = (await post(base, '/api/market/refresh', { ticker: 'AAPL' })).data.results[0];
  assert.equal(calls.at(-1).path, '/iex/aapl');
  assert.deepEqual([r.ok, r.last_date, r.last_close_date], [true, '2026-12-22', '2026-12-21']);
  assert.deepEqual(r.intraday, { date: '2026-12-22', price: 190.5, as_of: '2026-12-22T14:31:00-05:00', market_closed: false });
  assert.deepEqual(await candle('2026-12-22'), { close: 190.5, source: 'tiingo_iex' });
  assert.deepEqual(await quote(), { ltp: 190.5, prev: (await candle('2026-12-21')).close, at: '2026-12-22 14:31' }); // prev = Monday's close
  const t = (await get(base, '/api/market/tracked')).data.tracked.find((x) => x.symbol === 'AAPL');
  assert.deepEqual([t.intraday, t.ltp, t.candles.at(-1).date], [true, 190.5, '2026-12-22']);
  assert.equal(t.stored.days, (await q(`SELECT count(*)::int n FROM ib.price_candles c JOIN ib.instruments i ON i.id = c.instrument_id WHERE i.symbol = 'AAPL' AND source = 'tiingo'`))[0].n); // history count: official bars only
  const hub = (await get(base, '/api/hub')).data;
  assert.deepEqual([hub.quotes.AAPL.intraday, hub.quotes.AAPL.ltp, hub.prices.AAPL.candles.at(-1).date], [true, 190.5, '2026-12-22']);

  // later the same day: the provisional candle moves with the price
  iex = { ...iex, timestamp: '2026-12-22T15:59:00-05:00', tngoLast: 191.25 };
  calls.length = 0;
  await post(base, '/api/market/refresh', { ticker: 'AAPL' });
  assert.equal(calls.find((c) => c.path.endsWith('/prices')).params.startDate, '2026-12-16'); // top-up still from the last official bar
  assert.deepEqual(await candle('2026-12-22'), { close: 191.25, source: 'tiingo_iex' });

  // Tuesday's end-of-day bar is published: it replaces the provisional candle; IEX is ignored for that day
  lastDay = '2026-12-22';
  r = (await post(base, '/api/market/refresh', { ticker: 'AAPL' })).data.results[0];
  assert.equal(r.intraday, null);
  const tue = await candle('2026-12-22');
  assert.equal(tue.source, 'tiingo'); assert.notEqual(tue.close, 191.25);
  assert.deepEqual(await quote(), { ltp: tue.close, prev: (await candle('2026-12-21')).close, at: '2026-12-22 16:00' });
  assert.equal((await get(base, '/api/hub')).data.quotes.AAPL.intraday, false);

  // Wed before the open: IEX still shows Tuesday's last trade -> nothing stored for Wednesday
  iex = { ...iex, timestamp: '2026-12-23T08:10:00-05:00' };
  r = (await post(base, '/api/market/refresh', { ticker: 'AAPL' })).data.results[0];
  assert.equal(r.intraday, null);
  assert.equal(await candle('2026-12-23'), undefined);

  // IEX failing doesn't fail the refresh
  iex = 'error';
  r = (await post(base, '/api/market/refresh', { ticker: 'AAPL' })).data.results[0];
  assert.equal(r.ok, true); assert.match(r.intraday_error, /IEX is down/);
  iex = null;
});

test('ETF on NYSE Arca works; non-US, no-data, unknown and invalid tickers are refused', { skip }, async () => {
  const spy = await post(base, '/api/market/track', { ticker: 'SPY', years: 1 });
  assert.equal(spy.data.exchange, 'NYSEARCA');
  const cn = await post(base, '/api/market/track', { ticker: '600519' });
  assert.equal(cn.status, 422); assert.match(cn.data.error, /SHG/);
  assert.equal((await post(base, '/api/market/track', { ticker: 'NEWCO' })).status, 404);
  const zz = await post(base, '/api/market/track', { ticker: 'ZZZZ' });
  assert.equal(zz.status, 404);
  assert.match(zz.data.error, /^ZZZZ: Ticker not found on Tiingo\. Did you mean AAPL \(Apple Inc\), APLD/); // suggestions from search
  assert.equal((await post(base, '/api/market/track', { ticker: '../../etc' })).status, 400);
  assert.equal((await q(`SELECT count(*)::int n FROM ib.instruments WHERE symbol IN ('600519', 'NEWCO', 'ZZZZ')`))[0].n, 0);
});

test('search goes through the server and hides the key', { skip }, async () => {
  const { status, data } = await get(base, '/api/market/search?q=apple');
  assert.equal(status, 200);
  assert.deepEqual(data.results.map((r) => r.ticker), ['AAPL', 'APLD']);
  assert.ok(!JSON.stringify(data).includes('test-key'));
});

test('untrack removes from the Hub but keeps price history; held stocks with data still listed', { skip }, async () => {
  assert.equal((await post(base, '/api/market/untrack', { ticker: 'SPY' })).status, 200);
  assert.equal((await post(base, '/api/market/untrack', { ticker: 'SPY' })).status, 404);
  assert.ok((await q(`SELECT count(*)::int n FROM ib.price_candles c JOIN ib.instruments i ON i.id = c.instrument_id WHERE i.symbol = 'SPY'`))[0].n > 200);
  // hold SPY at a broker -> appears again as held (watchlist=false)
  const [u] = await q(`SELECT id FROM ib.users WHERE email = 'mkt@example.com'`);
  const [c] = await q(`INSERT INTO ib.broker_connections (user_id, broker, method, status) VALUES ($1, 'vested', 'manual_upload', 'connected') RETURNING id`, [u.id]);
  await q(`INSERT INTO ib.holdings (user_id, connection_id, instrument_id, quantity, average_price) SELECT $1, $2, id, 3, 400 FROM ib.instruments WHERE symbol = 'SPY'`, [u.id, c.id]);
  const t = (await get(base, '/api/market/tracked')).data.tracked;
  assert.deepEqual(t.map((x) => [x.symbol, x.watchlist]), [['AAPL', true], ['SPY', false]]);
});
