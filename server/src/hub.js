// Hub data for the web app, in the same shape as ui-mock/data.js (so the UI reads DB data the way it read mock data),
// plus note creation.

const BROKER = {
  zerodha: { name: 'Zerodha', markets: ['NSE', 'BSE'], price_alerts: 'kite' },
  indmoney: { name: 'INDmoney', markets: ['NSE', 'BSE', 'NASDAQ', 'NYSE'], price_alerts: 'new_app' },
  vested: { name: 'Vested', markets: ['NASDAQ', 'NYSE'], price_alerts: 'new_app' },
};
// Run queries one at a time on the same client (pg doesn't allow concurrent queries on one client).
const inOrder = async (fns) => { const out = []; for (const f of fns) out.push(await f()); return out; };
const num = (v) => (v == null ? null : Number(v));
const ymd = (d) => (d == null ? null : String(d).slice(0, 10)); // dates are selected as ::text (no timezone shift)

/** GET /api/hub — everything the Hub, stock pages and Notes tab need for one user. */
export async function loadHub(client, userId, { maxCandles = 1900, defaultFx = Number(process.env.FX_USDINR || 88.4) } = {}) {
  const [user, conns, lots, trades, dash, notes, fx] = await inOrder([
    () => client.query('SELECT id, name, email, base_currency::text AS base_currency FROM users WHERE id = $1', [userId]),
    () => client.query(`SELECT broker::text AS broker, method::text AS method, status::text AS status, account_id, session_expires_at, last_synced_at, stale_after_days
                    FROM broker_connections WHERE user_id = $1 ORDER BY broker`, [userId]),
    () => client.query(`SELECT c.broker::text AS broker, i.currency::text AS currency, i.symbol, i.exchange::text AS exchange, h.quantity, h.average_price, h.fx_rate, h.first_bought_on
                    FROM holdings h JOIN broker_connections c ON c.id = h.connection_id JOIN instruments i ON i.id = h.instrument_id
                   WHERE h.user_id = $1 ORDER BY i.symbol, c.broker`, [userId]),
    () => client.query(`SELECT t.id, i.symbol, c.broker::text AS broker, t.side::text AS side, t.quantity, t.price, t.price_is_estimate AS price_estimated, t.executed_at, t.source::text AS source
                    FROM trades t JOIN broker_connections c ON c.id = t.connection_id JOIN instruments i ON i.id = t.instrument_id
                   WHERE t.user_id = $1 ORDER BY t.executed_at`, [userId]),
    () => client.query(`SELECT i.symbol, d.state::text AS state, d.added_at FROM dashboard_items d JOIN instruments i ON i.id = d.instrument_id
                   WHERE d.user_id = $1 ORDER BY d.added_at, i.symbol`, [userId]),
    () => client.query(`SELECT n.id, i.symbol, n.kind::text AS kind, n.stance::text AS stance, n.intent::text AS intent, n.body, n.url, n.anchor_date::text AS anchor_date, n.anchor_price, n.created_at
                    FROM notes n JOIN instruments i ON i.id = n.instrument_id WHERE n.user_id = $1 ORDER BY n.created_at`, [userId]),
    () => client.query(`SELECT rate, as_of FROM fx_rates WHERE pair = 'USDINR' ORDER BY as_of DESC LIMIT 1`),
  ]);
  // This profile's latest rupee rate: from its most recent import of an INR holding.
  const mine = (await client.query(
    `SELECT h.fx_rate AS rate, h.synced_at AS as_of FROM holdings h JOIN instruments i ON i.id = h.instrument_id
      WHERE h.user_id = $1 AND i.currency = 'INR' AND h.fx_rate IS NOT NULL ORDER BY h.synced_at DESC LIMIT 1`, [userId])).rows[0];

  // Instruments the user touches: holdings, Hub list, notes.
  const insts = (await client.query(
    `SELECT DISTINCT i.id, i.symbol, i.name, i.exchange::text AS exchange, i.currency::text AS currency
       FROM instruments i
      WHERE i.id IN (SELECT instrument_id FROM holdings WHERE user_id = $1
                     UNION SELECT instrument_id FROM dashboard_items WHERE user_id = $1
                     UNION SELECT instrument_id FROM notes WHERE user_id = $1)`, [userId])).rows;
  const ids = insts.map((i) => i.id);
  const [candles, quotes] = ids.length ? await inOrder([
    () => client.query(`SELECT instrument_id, trade_date::text AS trade_date, close, source FROM (
                    SELECT instrument_id, trade_date, close, source, row_number() OVER (PARTITION BY instrument_id ORDER BY trade_date DESC) AS rn
                      FROM price_candles WHERE instrument_id = ANY($1)) x
                   WHERE rn <= $2 ORDER BY instrument_id, trade_date`, [ids, maxCandles]),
    () => client.query('SELECT instrument_id, ltp, prev_close, as_of FROM quotes WHERE instrument_id = ANY($1)', [ids]),
  ]) : [{ rows: [] }, { rows: [] }];

  const symOf = new Map(insts.map((i) => [i.id, i]));
  const prices = {}, lastSource = {};
  for (const c of candles.rows) {
    const i = symOf.get(c.instrument_id);
    (prices[i.symbol] ||= { symbol: i.symbol, currency: i.currency, source: c.source, candles: [] }).candles.push({ date: ymd(c.trade_date), close: num(c.close) });
    lastSource[i.symbol] = c.source; // rows are in date order: ends with the latest
  }
  const quoteMap = {};
  for (const q of quotes.rows) {
    const i = symOf.get(q.instrument_id);
    quoteMap[i.symbol] = { currency: i.currency, ltp: num(q.ltp), prev_close: num(q.prev_close), as_of: q.as_of, source: (prices[i.symbol] || {}).source || null,
      intraday: lastSource[i.symbol] === 'tiingo_iex' }; // today's price, the trading day hasn't closed in the end-of-day data yet
  }

  return {
    user: user.rows[0] || { id: userId, name: 'You', email: null, base_currency: 'INR' },
    connections: conns.rows.map((c) => ({ ...c, name: BROKER[c.broker].name, markets: BROKER[c.broker].markets, price_alerts: BROKER[c.broker].price_alerts })),
    holdings: lots.rows.map((h) => ({ ...h, quantity: num(h.quantity), average_price: num(h.average_price), fx_rate: num(h.fx_rate), first_bought_on: h.first_bought_on, thesis_id: null })),
    trades: trades.rows.map((t) => ({ ...t, quantity: num(t.quantity), price: num(t.price) })),
    instruments: insts.map(({ id, ...rest }) => rest),
    prices,
    quotes: quoteMap,
    dashboard: {
      hidden: dash.rows.filter((d) => d.state === 'hidden').map((d) => d.symbol),
      watchlist: dash.rows.filter((d) => d.state === 'watchlist').map((d) => ({ symbol: d.symbol, added_at: d.added_at })),
    },
    notes: notes.rows.map(noteOut),
    // Rupees per US dollar used for today's value of INR holdings: your latest import, else the fx feed, else the default.
    fx: mine ? { USDINR: num(mine.rate), as_of: mine.as_of, source: 'import' }
      : fx.rows[0] ? { USDINR: num(fx.rows[0].rate), as_of: fx.rows[0].as_of, source: 'fx_rates' } : { USDINR: defaultFx, as_of: null, source: 'default' },
  };
}

function noteOut(n) {
  return { id: n.id, symbol: n.symbol, thesis_id: null, kind: n.kind, stance: n.stance, intent: n.intent || null, body: n.body, url: n.url || undefined, created_at: n.created_at,
    ...(n.anchor_date ? { anchor: { date: ymd(n.anchor_date), price: num(n.anchor_price) } } : {}) };
}

export class NoteError extends Error { constructor(m, status = 422) { super(m); this.status = status; } }
const KINDS = ['text', 'link', 'screenshot', 'voice'];
const STANCES = ['strengthens', 'weakens', 'neutral'];
const INTENTS = ['buy', 'sell', 'fyi'];

/** POST /api/notes { symbol, exchange?, kind, stance, intent?, body, url?, anchor?: { date, price } } */
export async function createNote(client, userId, b) {
  const symbol = String(b.symbol || '').trim().toUpperCase();
  const kind = b.kind || 'text';
  const stance = b.stance || 'neutral';
  const body = typeof b.body === 'string' ? b.body.trim() : '';
  if (!symbol) throw new NoteError('symbol is required.');
  if (!KINDS.includes(kind)) throw new NoteError(`kind must be one of ${KINDS.join(', ')}.`);
  if (!STANCES.includes(stance)) throw new NoteError(`stance must be one of ${STANCES.join(', ')}.`);
  const intent = b.intent == null || b.intent === '' ? null : String(b.intent).toLowerCase();
  if (intent !== null && !INTENTS.includes(intent)) throw new NoteError(`intent must be one of ${INTENTS.join(', ')}.`);
  if (!body) throw new NoteError('The note is empty.');
  if (body.length > 5000) throw new NoteError('The note is longer than 5,000 characters.');
  let url = b.url ? String(b.url).trim() : null;
  if (url && !/^https?:\/\/\S+$/i.test(url)) throw new NoteError('Link must start with http:// or https://.');
  if (kind === 'link' && !url) throw new NoteError('A link note needs a URL.');
  let anchorDate = null, anchorPrice = null;
  if (b.anchor) {
    anchorDate = String(b.anchor.date || '').slice(0, 10);
    anchorPrice = Number(b.anchor.price);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(anchorDate) || !Number.isFinite(anchorPrice) || anchorPrice < 0) throw new NoteError('anchor needs a YYYY-MM-DD date and a price.');
  }
  // The user's own instrument first (holding / Hub), then any listing with that symbol.
  const inst = (await client.query(
    `SELECT i.id FROM instruments i
      WHERE i.symbol = $2 AND ($3::text IS NULL OR i.exchange::text = $3)
      ORDER BY (i.id IN (SELECT instrument_id FROM holdings WHERE user_id = $1 UNION SELECT instrument_id FROM dashboard_items WHERE user_id = $1)) DESC, i.exchange
      LIMIT 1`, [userId, symbol, b.exchange || null])).rows[0];
  if (!inst) throw new NoteError(`${symbol} isn't in the database. Add it from Market data or import it first.`, 404);
  const r = await client.query(
    `INSERT INTO notes (user_id, instrument_id, kind, stance, body, url, anchor_date, anchor_price, intent)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $10)
     RETURNING id, $9::text AS symbol, kind::text AS kind, stance::text AS stance, intent::text AS intent, body, url, anchor_date::text AS anchor_date, anchor_price, created_at`,
    [userId, inst.id, kind, stance, body, url, anchorDate, anchorPrice, symbol, intent]);
  return noteOut(r.rows[0]);
}

/** POST /api/notes/update { id, body?, intent?, stance? } — edit a note's text, Buy/Sell/FYI type or stance. */
export async function updateNote(client, userId, b) {
  if (!/^[0-9a-f-]{36}$/i.test(String(b.id || ''))) throw new NoteError('Invalid note id.', 400);
  const sets = [], vals = [b.id, userId];
  const set = (col, v, cast) => { vals.push(v); sets.push(`${col} = $${vals.length}${cast || ''}`); };
  if (b.body !== undefined) {
    const body = typeof b.body === 'string' ? b.body.trim() : '';
    if (!body) throw new NoteError('The note is empty.');
    if (body.length > 5000) throw new NoteError('The note is longer than 5,000 characters.');
    set('body', body);
  }
  if (b.intent !== undefined) {
    const intent = b.intent == null || b.intent === '' ? null : String(b.intent).toLowerCase();
    if (intent !== null && !INTENTS.includes(intent)) throw new NoteError(`intent must be one of ${INTENTS.join(', ')}.`);
    set('intent', intent, '::note_intent');
  }
  if (b.stance !== undefined) {
    if (!STANCES.includes(b.stance)) throw new NoteError(`stance must be one of ${STANCES.join(', ')}.`);
    set('stance', b.stance, '::note_stance');
  }
  if (!sets.length) throw new NoteError('Nothing to change.', 400);
  const r = await client.query(
    `UPDATE notes n SET ${sets.join(', ')}, updated_at = now() FROM instruments i
      WHERE n.id = $1 AND n.user_id = $2 AND i.id = n.instrument_id
      RETURNING n.id, i.symbol, n.kind::text AS kind, n.stance::text AS stance, n.intent::text AS intent, n.body, n.url,
                n.anchor_date::text AS anchor_date, n.anchor_price, n.created_at`, vals);
  if (!r.rowCount) throw new NoteError('Note not found.', 404);
  return noteOut(r.rows[0]);
}

/** POST /api/dashboard/add { symbol } — put a stock you already have (held, noted or tracked before) on your Hub.
 *  New US stocks are added from Market data instead (that also fetches their prices). */
export async function addToDashboard(client, userId, rawSymbol) {
  const symbol = String(rawSymbol || '').trim().toUpperCase();
  if (!symbol) throw new NoteError('symbol is required.');
  const inst = (await client.query(
    `SELECT i.id FROM instruments i WHERE i.symbol = $2
      ORDER BY (i.id IN (SELECT instrument_id FROM holdings WHERE user_id = $1)) DESC, i.exchange LIMIT 1`, [userId, symbol])).rows[0];
  if (!inst) throw new NoteError(`${symbol} isn't in the database. Import it or add it from Market data.`, 404);
  await client.query(
    `INSERT INTO dashboard_items (user_id, instrument_id, state) VALUES ($1, $2, 'watchlist')
     ON CONFLICT (user_id, instrument_id) DO UPDATE SET state = 'watchlist'`, [userId, inst.id]);
  return { symbol };
}

/** DELETE-style: POST /api/notes/delete { id } */
export async function deleteNote(client, userId, id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) throw new NoteError('Invalid note id.', 400);
  return (await client.query('DELETE FROM notes WHERE id = $1 AND user_id = $2', [id, userId])).rowCount;
}
