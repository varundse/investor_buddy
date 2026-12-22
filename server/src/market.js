// Track a ticker: pull Tiingo end-of-day history into price_candles / quotes and put it on the user's Hub.

import { mapExchange, TiingoError } from './tiingo.js';

const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (dateStr, n) => { const d = new Date(dateStr + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d); };

async function upsertCandles(client, instrumentId, rows) {
  if (!rows.length) return 0;
  const r = await client.query(
    `INSERT INTO price_candles (instrument_id, trade_date, open, high, low, close, adj_close, volume, source, fetched_at)
     SELECT $1, d, o, h, l, c, a, v, 'tiingo', now()
       FROM unnest($2::date[], $3::numeric[], $4::numeric[], $5::numeric[], $6::numeric[], $7::numeric[], $8::bigint[]) AS t(d, o, h, l, c, a, v)
     ON CONFLICT (instrument_id, trade_date) DO UPDATE
       SET open = EXCLUDED.open, high = EXCLUDED.high, low = EXCLUDED.low, close = EXCLUDED.close,
           adj_close = EXCLUDED.adj_close, volume = EXCLUDED.volume, source = 'tiingo', fetched_at = now()`,
    [instrumentId, rows.map((x) => x.date), rows.map((x) => x.open), rows.map((x) => x.high), rows.map((x) => x.low),
     rows.map((x) => x.close), rows.map((x) => x.adj_close), rows.map((x) => (x.volume == null ? null : Math.round(x.volume)))]);
  return r.rowCount;
}

// Latest close and the one before it become the quote (Tiingo EOD bars settle ~5:30 PM New York time).
async function refreshQuote(client, instrumentId) {
  await client.query(
    `INSERT INTO quotes (instrument_id, ltp, prev_close, as_of)
     SELECT $1, last.close, COALESCE(prev.close, last.close), (last.trade_date + time '16:00') AT TIME ZONE 'America/New_York'
       FROM (SELECT trade_date, close FROM price_candles WHERE instrument_id = $1 ORDER BY trade_date DESC LIMIT 1) last
       LEFT JOIN LATERAL (SELECT close FROM price_candles WHERE instrument_id = $1 AND trade_date < last.trade_date ORDER BY trade_date DESC LIMIT 1) prev ON true
     ON CONFLICT (instrument_id) DO UPDATE SET ltp = EXCLUDED.ltp, prev_close = EXCLUDED.prev_close, as_of = EXCLUDED.as_of`,
    [instrumentId]);
}

/**
 * Fetch (or top up) history for one ticker and add it to the user's Hub.
 * years: how much history to pull (1–10, default 2 the first time). Later calls fetch only new days, or backfill
 * when `years` reaches further back than the stored history.
 */
export async function trackTicker(pool, tiingo, userId, rawTicker, { years, addToHub = true, today = new Date() } = {}) {
  const ticker = String(rawTicker || '').trim().toUpperCase();
  let meta;
  try { meta = await tiingo.meta(ticker); } // throws 400/404 for bad tickers
  catch (e) {
    if (e.status !== 404) throw e;
    // Not a ticker Tiingo knows: suggest the closest matches from its search (e.g. "FB" -> META).
    const hits = await tiingo.search(ticker).catch(() => []);
    const other = hits.filter((h) => h.ticker !== ticker).slice(0, 3);
    const exact = hits.find((h) => h.ticker === ticker);
    throw new TiingoError(`${ticker}: ${e.message.replace(/\.$/, '')}.`
      + (exact ? ` Tiingo's search does list ${ticker} (${exact.name}), but it has no daily prices for it.` : '')
      + (other.length ? ` Did you mean ${other.map((h) => `${h.ticker} (${h.name})`).join(', ')}?` : ''), 404);
  }
  if (!meta || !meta.startDate) throw new TiingoError(`Tiingo has no price data for ${ticker}.`, 404);
  const exchange = mapExchange(meta.exchangeCode);
  if (!exchange) throw new TiingoError(`${ticker} trades on ${meta.exchangeCode || 'an unknown exchange'}; only US listings (NASDAQ, NYSE, NYSE Arca, NYSE American, Cboe) are supported.`, 422);
  const symbol = String(meta.ticker || ticker).toUpperCase();

  // Instrument first (short transaction), then the network call outside any transaction.
  const inst = (await pool.query(
    `INSERT INTO instruments (symbol, exchange, name, currency) VALUES ($1, $2, $3, 'USD')
     ON CONFLICT (exchange, symbol) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    [symbol, exchange, (meta.name || symbol).slice(0, 200)])).rows[0];
  const have = (await pool.query('SELECT min(trade_date)::text AS first, max(trade_date)::text AS last FROM price_candles WHERE instrument_id = $1 AND source = $2', [inst.id, 'tiingo'])).rows[0];

  // First time: `years` of history (default 2). Later: only new days, unless `years` asks for more history than
  // is stored (backfill, e.g. the Hub's 3Y/5Y ranges); then re-fetch from that start (upsert makes overlap harmless).
  const yrs = Math.min(10, Math.max(1, Number(years) || 2));
  const wanted = [iso(new Date(today.getTime() - yrs * 365.25 * 86400000)), String(meta.startDate).slice(0, 10)].sort().pop();
  const from = !have.last ? wanted
    : years != null && addDays(wanted, 10) < have.first ? wanted
      : addDays(have.last, -5); // small overlap picks up late corrections
  const rows = await tiingo.prices(symbol, { startDate: from });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const written = await upsertCandles(client, inst.id, rows);
    await refreshQuote(client, inst.id);
    if (addToHub) {
      await client.query(
        `INSERT INTO dashboard_items (user_id, instrument_id, state) VALUES ($1, $2, 'watchlist')
         ON CONFLICT (user_id, instrument_id) DO UPDATE SET state = 'watchlist'`, [userId, inst.id]);
    }
    await client.query('COMMIT');
    const span = (await client.query(
      `SELECT count(*)::int AS n, min(trade_date)::text AS first, max(trade_date)::text AS last FROM price_candles WHERE instrument_id = $1`, [inst.id])).rows[0];
    return { symbol, name: meta.name || symbol, exchange, fetched_from: from, rows_received: rows.length, rows_written: written, candles: span.n, first_date: span.first, last_date: span.last };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Stocks on the user's Hub that have Tiingo data, with recent candles and quote — what the Hub loads. */
export async function trackedForHub(client, userId, { days = 420 } = {}) {
  const r = await client.query(
    `WITH hub AS (
       SELECT d.instrument_id, (d.state = 'watchlist') AS watchlist, d.added_at FROM dashboard_items d WHERE d.user_id = $1 AND d.state = 'watchlist'
       UNION
       SELECT h.instrument_id, false, NULL FROM holdings h WHERE h.user_id = $1
     )
     SELECT i.symbol, i.exchange::text AS exchange, i.name, i.currency::text AS currency,
            bool_or(hub.watchlist) AS watchlist, min(hub.added_at) AS added_at,
            q.ltp::float AS ltp, q.prev_close::float AS prev_close, q.as_of,
            (SELECT json_agg(json_build_object('date', c.trade_date, 'close', c.close::float) ORDER BY c.trade_date)
               FROM (SELECT trade_date, close FROM price_candles WHERE instrument_id = i.id AND source = 'tiingo'
                      ORDER BY trade_date DESC LIMIT $2) c) AS candles,
            (SELECT json_build_object('days', count(*), 'first', min(trade_date), 'fetched_at', max(fetched_at))
               FROM price_candles WHERE instrument_id = i.id AND source = 'tiingo') AS stored
       FROM hub JOIN instruments i ON i.id = hub.instrument_id LEFT JOIN quotes q ON q.instrument_id = i.id
      WHERE EXISTS (SELECT 1 FROM price_candles c WHERE c.instrument_id = i.id AND c.source = 'tiingo')
      GROUP BY i.id, q.ltp, q.prev_close, q.as_of
      ORDER BY i.symbol`, [userId, days]);
  return r.rows.map((x) => ({ ...x, candles: x.candles || [] }));
}

export async function untrack(client, userId, rawTicker) {
  const r = await client.query(
    `DELETE FROM dashboard_items d USING instruments i
      WHERE d.instrument_id = i.id AND d.user_id = $1 AND i.symbol = $2 AND d.state = 'watchlist'`, [userId, String(rawTicker).toUpperCase()]);
  return r.rowCount; // candles are kept (shared feed data)
}
