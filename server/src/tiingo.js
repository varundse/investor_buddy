// Minimal Tiingo REST client (end-of-day prices + ticker search).
// Docs: https://www.tiingo.com/documentation/general/overview
//   GET /tiingo/daily/<ticker>                       -> meta { ticker, name, exchangeCode, startDate, endDate, description }
//   GET /tiingo/daily/<ticker>/prices?startDate=...   -> [{ date, open, high, low, close, volume, adjClose, ... }]
//   GET /tiingo/utilities/search?query=...            -> [{ ticker, name, assetType, isActive, ... }]  (beta endpoint)
//   GET /iex/<ticker>                                 -> [{ ticker, timestamp, tngoLast, last, mid, prevClose, open, high, low, volume, ... }]
//                                                        (today's price during US market hours; IEX data, a few minutes delayed on free plans)
// The token is sent as "Authorization: Token <key>" and never leaves the server.

const BASE = 'https://api.tiingo.com';

export class TiingoError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export const TICKER_RE = /^[A-Za-z0-9][A-Za-z0-9.\-]{0,11}$/;

// Tiingo exchangeCode -> our exchange_code enum. Anything else (OTC, non-US) is not supported.
export function mapExchange(code) {
  const c = String(code || '').toUpperCase().replace(/[\s_-]/g, '');
  if (c === 'NASDAQ' || c.startsWith('NASDAQ')) return 'NASDAQ';
  if (c === 'NYSE') return 'NYSE';
  if (c === 'NYSEARCA' || c === 'ARCA') return 'NYSEARCA';
  if (c === 'NYSEMKT' || c === 'AMEX' || c === 'NYSEAMERICAN') return 'NYSEMKT';
  if (c === 'BATS' || c === 'CBOE' || c === 'BZX') return 'BATS';
  return null;
}

export function createTiingo({ apiKey = process.env.TIINGO_API_KEY, fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}) {
  async function get(path, params = {}, { quiet404 = false } = {}) {
    if (!apiKey) throw new TiingoError('Tiingo is not configured: set TIINGO_API_KEY on the server.', 503);
    const url = new URL(path, BASE);
    for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, v);
    let res;
    try {
      res = await fetchImpl(url, { headers: { Authorization: `Token ${apiKey}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new TiingoError(`Could not reach Tiingo (${e.name === 'TimeoutError' ? 'timed out' : e.message}).`, 502);
    }
    const text = await res.text();
    let body; try { body = text ? JSON.parse(text) : null; } catch { body = text; }
    if (res.ok) return body;
    const detail = (body && body.detail) || (typeof body === 'string' ? body.slice(0, 200) : '');
    if (res.status === 404) {
      // Logged without the token so a "not found" can be diagnosed from the server console.
      if (!quiet404) console.warn(`Tiingo 404 for ${url.pathname}${detail ? `: ${detail}` : ''}`);
      throw new TiingoError(`Ticker not found on Tiingo${detail && !/^not found\.?$/i.test(detail) ? ` (Tiingo said: ${detail})` : ''}.`, 404);
    }
    if (res.status === 401 || res.status === 403) throw new TiingoError('Tiingo rejected the API key (check TIINGO_API_KEY).', 502);
    if (res.status === 429) throw new TiingoError('Tiingo rate limit reached. Try again later.', 429);
    throw new TiingoError(`Tiingo error ${res.status}${detail ? `: ${detail}` : ''}`, 502);
  }

  const searchCache = new Map(); // query -> { at, rows }  (search counts against the hourly request limit)
  return {
    configured: Boolean(apiKey),
    async search(query) {
      const q = String(query || '').trim().slice(0, 40);
      if (q.length < 1) return [];
      const key = q.toLowerCase();
      const hit = searchCache.get(key);
      if (hit && Date.now() - hit.at < 10 * 60_000) return hit.rows;
      const rows = await get('/tiingo/utilities/search', { query: q });
      const out = (Array.isArray(rows) ? rows : [])
        .filter((r) => r && r.ticker && r.isActive !== false && ['Stock', 'ETF'].includes(r.assetType))
        .slice(0, 15)
        .map((r) => ({ ticker: String(r.ticker).toUpperCase(), name: r.name || r.ticker, asset_type: r.assetType }));
      searchCache.set(key, { at: Date.now(), rows: out });
      return out;
    },
    async meta(ticker) {
      if (!TICKER_RE.test(ticker)) throw new TiingoError('Invalid ticker.', 400);
      return get(`/tiingo/daily/${encodeURIComponent(ticker.toLowerCase())}`);
    },
    /** Latest intraday price, or null if Tiingo has none. { price, open, high, low, volume, prev_close, at } */
    async iex(ticker) {
      if (!TICKER_RE.test(ticker)) throw new TiingoError('Invalid ticker.', 400);
      let rows;
      try { rows = await get(`/iex/${encodeURIComponent(ticker.toLowerCase())}`, {}, { quiet404: true }); }
      catch (e) { if (e.status === 404) return null; throw e; } // not on IEX: no intraday price
      const r = Array.isArray(rows) ? rows[0] : rows;
      const price = r && (r.tngoLast ?? r.last ?? r.mid);
      if (!r || !(Number(price) > 0) || !r.timestamp) return null;
      const n = (v) => (v == null || !(Number(v) > 0) ? null : Number(v));
      return { price: Number(price), open: n(r.open), high: n(r.high), low: n(r.low), volume: r.volume == null ? null : Number(r.volume), prev_close: n(r.prevClose), at: r.timestamp };
    },
    async prices(ticker, { startDate, endDate } = {}) {
      if (!TICKER_RE.test(ticker)) throw new TiingoError('Invalid ticker.', 400);
      const rows = await get(`/tiingo/daily/${encodeURIComponent(ticker.toLowerCase())}/prices`, { startDate, endDate, format: 'json', resampleFreq: 'daily' });
      return (Array.isArray(rows) ? rows : []).filter((r) => r && r.date && r.close != null).map((r) => ({
        date: String(r.date).slice(0, 10), open: r.open, high: r.high, low: r.low, close: r.close, adj_close: r.adjClose, volume: r.volume,
      }));
    },
  };
}
