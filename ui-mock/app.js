// Investor Buddy — web UI mock. Plain JS, hash routing, in-memory state.
// Brokers: Zerodha (Kite Connect API), INDmoney (API), Vested (manual CSV upload).
// Every mutation is annotated with the backend call it stands in for.

const App = (() => {
  // notes belong to a stock; fill in symbol for older mock notes that only had thesis_id
  const prep = (d) => { d.notes.forEach((n) => { if (!n.symbol) n.symbol = (d.theses.find((t) => t.id === n.thesis_id) || {}).symbol; }); return d; };
  // Served by the Investor Buddy server (/mock/...): no mock data. The Hub starts empty and loads the user's
  // holdings, Tiingo prices and notes from Postgres (GET /api/hub); notes are saved there (POST /api/notes).
  // Opened as a file or on GitHub Pages it is the self-contained mock (data.js + prices.js).
  const API = location.protocol.startsWith('http') && location.pathname.startsWith('/mock/');
  const EMPTY = () => ({
    user: { name: 'You', base_currency: 'INR' }, connections: [], dashboard: { hidden: [], watchlist: [] }, fx: { USDINR: 88.4, as_of: null, source: 'default' },
    holdings: [], trades: [], sync_events: [], theses: [], notes: [], triggers: [], trigger_events: [], briefs: {}, decisions: [],
    instruments: [], prices: {}, quotes: {},
    integrations: {
      data_feed: { provider: 'Not connected yet', status: 'off', covers: ['results & earnings dates', 'corporate actions', 'news'] },
      market_data: { provider: 'Tiingo', status: 'ok', delay: 'end of day', covers: ['NASDAQ', 'NYSE', 'NYSE Arca', 'NYSE American', 'Cboe'], note: 'US stocks and ETFs' },
    },
  });
  let db = API ? EMPTY() : prep(structuredClone(window.MOCK));
  const NOW = API ? new Date() : new Date('2026-12-11T10:30:00+05:30');
  const hub = { loading: API, error: null, marketData: false }; // API mode: load state of GET /api/hub
  const ui = {
    stockTab: 'thesis', triggerFilter: 'proposed', ranges: {}, view: 'grid', filter: 'all', market: 'all', broker: 'all',
    capture: null, modal: null, nextModal: null, review: {}, briefLoading: false, upload: null, bubble: null,
  };
  let seq = 100;
  const id = (p) => `${p}_${++seq}`;

  // ---------- helpers ----------
  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n, ccy = 'INR', dp = 2) => (ccy === 'USD' ? '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: dp }) : '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: dp }));
  const money0 = (n, ccy) => money(Math.round(n), ccy, 0);
  const inr = (n, dp) => money(n, 'INR', dp);
  const inr0 = (n) => money0(n, 'INR');
  const pct = (n) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(2)}%`;
  const signed = (n, ccy = 'INR') => `${n >= 0 ? '+' : '−'}${money0(Math.abs(n), ccy)}`;
  const arrow = (n) => (n >= 0 ? '▲' : '▼');
  const cls = (n) => (n >= 0 ? 'up' : 'down');
  const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  const fmtShort = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  const fmtMonthYear = (iso) => `${new Date(iso).toLocaleDateString('en-IN', { month: 'short' })} ’${iso.slice(2, 4)}`;
  const daysSince = (iso) => Math.round((NOW - new Date(iso)) / 86400000);
  const rel = (iso) => {
    const ms = new Date(iso) - NOW;
    if (ms < 0 && ms > -86400000) { const h = Math.round(-ms / 3600000); return h < 1 ? 'just now' : `${h}h ago`; }
    const d = Math.round(ms / 86400000);
    if (d === 0) return 'today';
    if (d === -1) return 'yesterday';
    if (d === 1) return 'tomorrow';
    if (d < 0) return -d < 60 ? `${-d} days ago` : fmtDate(iso);
    return d < 60 ? `in ${d} days` : fmtDate(iso);
  };
  const stamp = () => (API ? new Date() : NOW).toISOString(); // mock mode keeps its fixed clock
  const inDays = (n) => new Date(NOW.getTime() + n * 86400000).toISOString();
  // Units of a currency per 1 US dollar: today's (latest known) rate, and the rate a lot was bought at (from the import).
  const rateNow = (ccy) => (ccy === 'USD' ? 1 : db.fx.USDINR);
  const lotRate = (h) => (h.currency === 'USD' ? 1 : h.fx_rate || db.fx.USDINR);

  // ---------- brokers & positions ----------
  const BROKERS = {
    zerodha: { name: 'Zerodha', app: 'Kite', method: 'Kite Connect API', how: 'Sign in with Kite. Holdings sync each time you open Investor Buddy; the Kite session ends at 6 AM daily.' },
    indmoney: { name: 'INDmoney', app: 'INDmoney', method: 'INDmoney API', how: 'Approve read-only access in INDmoney. Holdings sync on open and on demand.' },
    vested: { name: 'Vested', app: 'Vested', method: 'CSV upload', how: 'Vested has no API. Export your holdings as a CSV (or fill our template) and upload it. Investor Buddy compares it with your last upload.' },
  };
  const conn = (b) => db.connections.find((c) => c.broker === b);
  const live = (b) => { const c = conn(b); return c && c.status !== 'disconnected'; };
  const isStale = (c) => c.method === 'manual_upload' && c.status !== 'disconnected' && daysSince(c.last_synced_at) > c.stale_after_days;
  const marketOf = (exchange) => (['NSE', 'BSE'].includes(exchange) ? 'IN' : 'US');

  // ----- data from the Investor Buddy server (API mode) -----
  const feed = { symbols: new Set(), asOf: null }; // stocks with Tiingo prices, and the latest close date
  const isLive = (sym) => feed.symbols.has(sym);
  async function api(path, body) {
    const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.ok === false) throw new Error(data.error || `Server error (HTTP ${r.status})`);
    return data;
  }
  async function loadHub() {
    if (!API) return;
    try {
      const d = await api('/api/hub');
      db = { ...EMPTY(), user: d.user, connections: d.connections, holdings: d.holdings, trades: d.trades, instruments: d.instruments,
        prices: d.prices, quotes: d.quotes, dashboard: d.dashboard, notes: d.notes, fx: d.fx };
      const tiingo = Object.values(d.prices).filter((p) => p.source === 'tiingo' && p.candles.length > 1);
      feed.symbols = new Set(tiingo.map((p) => p.symbol));
      feed.asOf = tiingo.map((p) => p.candles.at(-1).date).sort().pop() || null;
      hub.error = null; hub.marketData = !!d.market_data;
    } catch (e) {
      hub.error = e.message === 'Failed to fetch' ? 'Cannot reach the Investor Buddy server. Is npm start still running?' : e.message;
    }
    hub.loading = false;
    render();
  }
  // When a Tiingo price is from: the day's close, or today's intraday price (trading day not closed in the end-of-day data yet).
  const nyTime = (at) => new Date(at).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
  const priceWhen = (sym, q, closeWord = '') => (q && q.intraday && q.as_of
    ? `<span title="Today's price from Tiingo IEX. Replaced by the official close once the day's end-of-day data is published.">today, ${nyTime(q.as_of)} ET</span>`
    : `on ${fmtDate((db.prices[sym].candles.at(-1) || {}).date)}${closeWord}`);
  const liveCall = (path, body) => api(path, body).catch((e) => toast(esc(e.message)));
  const brokerPill = (b) => `<span class="pill broker ${b}">${BROKERS[b].name}</span>`;

  // One position per stock, aggregated across broker lots (GET /positions)
  function positions() {
    const map = new Map();
    db.holdings.filter((h) => live(h.broker)).forEach((h) => {
      let p = map.get(h.symbol);
      if (!p) { p = { symbol: h.symbol, exchange: h.exchange, market: marketOf(h.exchange), currency: h.currency, lots: [], quantity: 0, cost: 0, costUSD: 0, first_bought_on: h.first_bought_on, thesis_id: h.thesis_id }; map.set(h.symbol, p); }
      p.lots.push(h); p.quantity += h.quantity; p.cost += h.quantity * h.average_price; p.costUSD += (h.quantity * h.average_price) / lotRate(h);
      if (h.first_bought_on < p.first_bought_on) p.first_bought_on = h.first_bought_on;
      p.thesis_id = p.thesis_id || h.thesis_id;
    });
    return [...map.values()].map((p) => { const th = thesisBySym(p.symbol); return { ...p, average_price: p.cost / p.quantity, thesis_id: th && th.status !== 'closed' ? th.id : p.thesis_id }; });
  }
  const inst = (sym) => db.instruments.find((i) => i.symbol === sym) || { symbol: sym, name: sym, exchange: 'NASDAQ', currency: 'USD' };
  const instMarket = (sym) => marketOf((position(sym) || inst(sym)).exchange);
  const isWatched = (sym) => db.dashboard.watchlist.some((w) => w.symbol === sym);
  // The Hub shows only the stocks you added (GET /dashboard). Holdings are not added automatically;
  // a held stock on the Hub shows its position.
  function tracked() {
    const ps = positions();
    return db.dashboard.watchlist.map((w) => {
      const p = ps.find((x) => x.symbol === w.symbol);
      if (p) return { ...p, held: true, added_at: w.added_at };
      const i = inst(w.symbol);
      return { symbol: w.symbol, exchange: i.exchange, market: marketOf(i.exchange), currency: i.currency, lots: [], quantity: 0, held: false, added_at: w.added_at };
    });
  }
  const position = (sym) => positions().find((p) => p.symbol === sym);
  const ccyOf = (sym) => (position(sym) || {}).currency || (db.quotes[sym] || {}).currency || inst(sym).currency || 'INR';

  const thesisBySym = (sym) => db.theses.find((t) => t.symbol === sym);
  const thesisById = (tid) => db.theses.find((t) => t.id === tid);
  const notesOf = (tid) => db.notes.filter((n) => n.thesis_id === tid).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const notesFor = (sym) => db.notes.filter((n) => n.symbol === sym).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const noteDate = (n) => (n.anchor ? n.anchor.date : n.created_at.slice(0, 10));
  // calendar day in IST (all mock timestamps are IST-based)
  const istDay = (iso) => new Date(new Date(iso).getTime() + 5.5 * 3600000).toISOString().slice(0, 10);
  // Orders in this stock on the day a note was written, merged per side (total qty, weighted avg price)
  function tradesOnNoteDay(n) {
    const day = istDay(n.created_at);
    const out = {};
    db.trades.filter((t) => t.symbol === n.symbol && istDay(t.executed_at) === day).forEach((t) => {
      const g = out[t.side] || (out[t.side] = { side: t.side, quantity: 0, cost: 0, priced: 0, brokers: new Set(), estimated: false });
      g.quantity += t.quantity; g.brokers.add(t.broker);
      if (t.price != null) { g.cost += t.quantity * t.price; g.priced += t.quantity; }
      if (t.price_estimated) g.estimated = true;
    });
    return ['BUY', 'SELL'].filter((k) => out[k]).map((k) => ({ ...out[k], avg: out[k].priced ? out[k].cost / out[k].priced : null }));
  }
  const tradeTags = (n) => tradesOnNoteDay(n).map((g) => `<span class="trade-tag ${g.side === 'BUY' ? 'buy' : 'sell'}"><b>${g.side === 'BUY' ? 'Bought' : 'Sold'}</b>
      ${g.quantity} share${g.quantity === 1 ? '' : 's'}${g.avg != null ? ` @ ${g.estimated ? '≈ ' : ''}${money(g.avg, ccyOf(n.symbol))} avg` : ''}
      <span class="tt-broker">· ${[...g.brokers].map((b) => BROKERS[b].name).join(', ')}</span></span>`).join('');
  const triggersOf = (tid) => db.triggers.filter((t) => t.thesis_id === tid);
  const unreviewed = () => db.trigger_events.filter((e) => e.status === 'unreviewed');
  const pendingSync = () => db.sync_events.filter((e) => e.status === 'pending' && !['WATCH', 'THESIS'].includes(e.type));
  const quote = (sym) => {
    const q = db.quotes[sym];
    if (!q) return null;
    const p = position(sym);
    const base = { ...q, day: q.ltp - q.prev_close, dayPct: (q.ltp / q.prev_close - 1) * 100 };
    return p ? { ...base, pnl: (q.ltp - p.average_price) * p.quantity, pnlPct: (q.ltp / p.average_price - 1) * 100, value: q.ltp * p.quantity } : base;
  };
  const nextTrigger = (tid) => triggersOf(tid).filter((t) => t.status === 'active')
    .map((t) => ({ t, at: t.params.review_on || t.params.expected_on })).filter((x) => x.at)
    .sort((a, b) => a.at.localeCompare(b.at))[0];

  const STATUS_LABEL = { intact: 'Thesis intact', review: 'Needs review', weakening: 'Weakening', closed: 'Closed' };
  const TYPE_ICON = { price: '$', pct_move: '%', target: '🎯', time: '🗓', event: '📣' };
  const typeIcon = (type, sym) => (type === 'price' ? (ccyOf(sym) === 'USD' ? '$' : '₹') : TYPE_ICON[type]);
  const TYPE_LABEL = { price: 'Price level', pct_move: '% move', target: 'Target', time: 'Review date', event: 'Event' };
  const RUNS_ON = {
    kite_alert: '<span class="pill kite">Kite alert</span>',
    price_watch: '<span class="pill app">Investor Buddy price watch</span>',
    scheduler: '<span class="pill app">Investor Buddy scheduler</span>',
    event_feed: '<span class="pill app">Event feed</span>',
  };
  const RUNS_ON_TEXT = { kite_alert: 'Kite alert', price_watch: 'Investor Buddy price watch', scheduler: 'Investor Buddy scheduler', event_feed: 'Event feed' };
  // What a chart note is about. Colours its dot on the chart (Buy green, Sell red, FYI blue) and shows as a tag.
  const INTENTS = [['buy', 'Buy'], ['sell', 'Sell'], ['fyi', 'FYI']];
  const INTENT_LABEL = Object.fromEntries(INTENTS);
  const intentTag = (n) => (INTENT_LABEL[n.intent] ? `<span class="intent-tag ${n.intent}">${INTENT_LABEL[n.intent]}</span>` : '');
  // right-hand side of a note: Buy / Sell / FYI tag, then the stance
  const noteTags = (n) => `<span class="note-tags">${intentTag(n)}${n.stance && n.stance !== 'neutral' ? `<span class="pill ${n.stance}">${n.stance}</span>` : ''}</span>`;
  const KIND_ICON = { text: '✎', link: '🔗', screenshot: '🖼', voice: '🎙' };
  const DECISION_LABEL = { hold: 'Hold', revise: 'Revise thesis', plan_to_sell: 'Plan to sell', snooze: 'Snooze', added: 'Added shares', trimmed: 'Trimmed', sold: 'Sold' };
  // Price triggers go to Kite only for NSE/BSE stocks with Zerodha connected; everything else uses Investor Buddy's price watch.
  const runsOnFor = (type, sym) => {
    if (type === 'time') return 'scheduler';
    if (type === 'event') return 'event_feed';
    return instMarket(sym) === 'IN' && live('zerodha') ? 'kite_alert' : 'price_watch';
  };
  // Chart time ranges: months back from the latest close, or a custom from–to range.
  const RANGES = [['1M', 1], ['2M', 2], ['6M', 6], ['1Y', 12], ['3Y', 36], ['5Y', 60]];
  const RANGE_MONTHS = { ...Object.fromEntries(RANGES), '3M': 3 }; // 3M: fixed small charts (Inbox, stock sidebar)
  const isoDay = (d) => d.toISOString().slice(0, 10);
  const shiftDay = (iso, { months = 0, days = 0 }) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - months); d.setUTCDate(d.getUTCDate() - days); return isoDay(d); };
  // The points to draw for a range. short = the range starts before the stored history does.
  function rangeWindow(all, range, custom) {
    if (!all.length) return { pts: [] };
    let from, to;
    if (range === 'CUSTOM' && custom && custom.from && custom.to) ({ from, to } = custom);
    else { to = all[all.length - 1].date; from = shiftDay(to, { months: RANGE_MONTHS[range] || 6 }); }
    return { pts: all.filter((p) => p.date >= from && p.date <= to), from, to, first: all[0].date, short: all[0].date > shiftDay(from, { days: -7 }) };
  }
  // Each chart has its own range, keyed 'hub:SYM' (Hub card) or 'stock:SYM' (stock page).
  const RANGE_DEFAULT = { hub: '6M', stock: '1Y' };
  const rangeOf = (key) => ui.ranges[key] || { range: RANGE_DEFAULT[key.split(':')[0]] || '6M', custom: null };
  const symOfKey = (key) => key.slice(key.indexOf(':') + 1);
  const domKey = (key) => key.replace(/[^A-Za-z0-9]/g, '_');
  // First / last stored close for a stock (bounds for the custom date inputs).
  function priceSpan(sym) {
    const c = (db.prices[sym] || {}).candles || [];
    return c.length ? { first: c[0].date, last: c[c.length - 1].date } : { first: null, last: isoDay(NOW) };
  }
  // The dates a preset range covers now (prefills Custom)
  function currentWindow(sym, range) {
    const sp = priceSpan(sym);
    return { from: shiftDay(sp.last, { months: RANGE_MONTHS[range] || 6 }), to: sp.last };
  }
  const rangeLabel = (range, custom) => (range === 'CUSTOM' && custom ? `${fmtDate(custom.from)} – ${fmtDate(custom.to)}` : `last ${range}`);
  // Years of history to ask Tiingo for, so a range is fully covered.
  const yearsFor = (from) => Math.min(10, Math.max(1, Math.ceil((NOW - new Date(from)) / (365.25 * 86400000) - 0.05)));
  // 1M 2M 6M 1Y 3Y 5Y + Custom (with from/to inputs) for one chart.
  function rangeControl(key, { small = false } = {}) {
    const { range, custom } = rangeOf(key);
    const c = custom || {};
    const k = esc(key), d = domKey(key);
    const sp = priceSpan(symOfKey(key));
    const bounds = `${sp.first ? `min="${sp.first}"` : ''} max="${sp.last}"`;
    const enter = `onkeydown="if(event.key==='Enter')App.applyRange('${k}')"`;
    const btns = [...RANGES.map(([r]) => [r, r]), ['CUSTOM', 'Custom']]
      .map(([r, l]) => `<button class="${range === r ? 'on' : ''}" onclick="App.setChartRange('${k}','${r}')">${l}</button>`).join('');
    // clicks here must not open the stock page (Hub cards are clickable)
    return `<div class="rangectl ${small ? 'sm' : ''}" onclick="event.stopPropagation()"><div class="seg">${btns}</div>
      ${range === 'CUSTOM' ? `<span class="daterange"><input type="date" id="rf-${d}" aria-label="From date" value="${c.from || ''}" ${bounds} ${enter}>
        <span class="meta">to</span><input type="date" id="rt-${d}" aria-label="To date" value="${c.to || ''}" ${bounds} ${enter}>
        <button class="btn small secondary" onclick="App.applyRange('${k}')">Apply</button></span>` : ''}</div>`;
  }

  let undoFn = null;
  function toast(msg, undo) {
    document.querySelectorAll('.toast').forEach((t) => t.remove());
    const el = document.createElement('div');
    el.className = 'toast'; el.innerHTML = msg + (undo ? ' <button class="toast-undo" onclick="App.undo()">Undo</button>' : '');
    undoFn = undo || null;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), undo ? 6000 : 2800);
  }
  const go = (hash) => { location.hash = hash; };
  const seg = (opts, cur, fn, full) => `<div class="seg ${full ? 'full' : ''}">${opts.map(([k, l]) => `<button class="${String(cur) === String(k) ? 'on' : ''}" onclick="${fn}('${k}')">${l}</button>`).join('')}</div>`;
  const brokerButtons = (sym) => (position(sym) ? position(sym).lots.map((l) => `<button class="btn broker" onclick="App.openBroker('${sym}','${l.broker}')">Open in ${BROKERS[l.broker].app} ↗</button>`).join('') : '');

  // ---------- charts (inline SVG, crosshair + tooltip) ----------
  // Prices come from the licensed market-data feed (prices.js), never from Kite.
  const chartReg = {};
  let chartSeq = 0;

  function niceTicks(min, max, count) {
    const raw = (max - min) / count;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
    const ticks = [];
    for (let v = Math.ceil(min / step) * step; v <= max; v += step) ticks.push(v);
    return ticks;
  }

  function chart(sym, { range = '6M', custom = null, w = 560, h = 170, detailed = false, highlight = null } = {}) {
    const all = (db.prices[sym] || {}).candles || [];
    const win = rangeWindow(all, range, custom);
    const pts = win.pts;
    const empty = (msg) => `<div class="chart"><div class="meta" style="padding:30px 0;text-align:center;min-height:${Math.round(h * 0.6)}px">${msg}</div></div>`;
    if (all.length < 2) return empty(API ? `No prices stored for ${esc(sym)}.${instMarket(sym) === 'US' ? ' Add it on the <a href="/market.html">Market data</a> page to pull prices from Tiingo.' : ' Tiingo covers US stocks only.'}` : 'No price data for this symbol in the mock feed');
    if (pts.length < 2) return empty(`No prices between ${fmtDate(win.from)} and ${fmtDate(win.to)}. Stored history: ${fmtDate(all[0].date)} – ${fmtDate(all[all.length - 1].date)}.`);
    const ccy = (db.prices[sym] || {}).currency || 'INR';
    const m0 = (v) => (ccy === 'USD' && v < 1000 ? money(v, ccy, v < 100 ? 1 : 0) : money0(v, ccy));
    const cid = `c${++chartSeq}`;
    const pos = position(sym);
    const th = thesisBySym(sym);
    const levels = th ? triggersOf(th.id).filter((t) => ['active', 'fired'].includes(t.status) && t.params.level)
      .map((t) => ({ v: t.params.level, fired: t.status === 'fired' || t.id === highlight, label: `⚑ ${m0(t.params.level)}` })) : [];
    const closes = pts.map((p) => p.close);
    const vals = [...closes, pos ? pos.average_price : closes[0], ...levels.map((l) => l.v)];
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const padV = (hi - lo) * 0.08 || hi * 0.02; lo -= padV; hi += padV;
    const L = 6, R = 58, T = 10, B = 22;
    const pw = w - L - R, ph = h - T - B;
    const x = (i) => L + (i * pw) / (pts.length - 1);
    const y = (v) => T + ph - ((v - lo) / (hi - lo)) * ph;

    const ticks = niceTicks(lo, hi, detailed ? 5 : 3);
    const grid = ticks.map((v) => `<line class="gridline" x1="${L}" x2="${L + pw}" y1="${y(v)}" y2="${y(v)}"/><text class="axis-text" x="${L + pw + 8}" y="${y(v) + 4}">${m0(v)}</text>`).join('');
    const xIdx = detailed ? [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * (pts.length - 1))) : [0, Math.round((pts.length - 1) / 2), pts.length - 1];
    // Long spans label month + year ("Mar ’24"); short ones day + month.
    const spanDays = (new Date(pts[pts.length - 1].date) - new Date(pts[0].date)) / 86400000;
    const fmtX = spanDays > 200 ? fmtMonthYear : fmtShort;
    const xlab = xIdx.map((i, k) => `<text class="axis-text" x="${x(i)}" y="${h - 5}" text-anchor="${k === 0 ? 'start' : k === xIdx.length - 1 ? 'end' : 'middle'}">${fmtX(pts[i].date)}</text>`).join('');

    const line = closes.map((c, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(c).toFixed(1)}`).join('');
    const area = `${line}L${x(pts.length - 1)},${T + ph}L${x(0)},${T + ph}Z`;

    let refs = '';
    if (pos) {
      const ya = y(pos.average_price);
      refs += `<line class="ref-avg" x1="${L}" x2="${L + pw}" y1="${ya}" y2="${ya}"/><text class="ref-text" x="${L + 4}" y="${ya - 5}">Avg ${m0(pos.average_price)}</text>`;
    }
    levels.forEach((l) => {
      const yl = y(l.v);
      refs += `<line class="ref-trig ${l.fired ? 'fired' : ''}" x1="${L}" x2="${L + pw}" y1="${yl}" y2="${yl}"/><text class="ref-text" x="${L + 4}" y="${yl + 14}">${l.label}</text>`;
    });
    const idxOf = (iso) => { if (!iso) return -1; const d = iso.slice(0, 10); return d < pts[0].date ? -1 : pts.findIndex((p) => p.date >= d); };
    if (pos) {
      const bi = idxOf(pos.first_bought_on);
      if (bi > 0) refs += `<line class="buy-mark" x1="${x(bi)}" x2="${x(bi)}" y1="${T}" y2="${T + ph}"/><text class="ref-text" x="${x(bi) + 4}" y="${T + 10}">Bought</text>`;
    }
    const noteAt = {};
    notesFor(sym).forEach((n) => { const i = idxOf(noteDate(n)); if (i >= 0) (noteAt[i] = noteAt[i] || []).push(n); });
    const dotCls = (ns) => { const withIntent = ns.find((n) => n.intent); return withIntent ? `intent ${withIntent.intent}` : ns[0].stance; };
    const dots = Object.entries(noteAt).map(([i, ns]) => `<circle class="note-dot ${dotCls(ns)}" cx="${x(+i)}" cy="${y(closes[+i])}" r="${detailed ? 6 : 4.5}"/>`).join('');

    chartReg[cid] = { sym, pts, w, h, L, pw, x, y, avg: pos && pos.average_price, noteAt, ccy };
    return `<div class="chart" data-cid="${cid}" title="">
      <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${sym} closing price, ${rangeLabel(range, custom)}, from ${m0(closes[0])} to ${m0(closes[closes.length - 1])}">
        <defs><linearGradient id="g${cid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#257de0" stop-opacity=".14"/><stop offset="1" stop-color="#257de0" stop-opacity="0"/></linearGradient></defs>
        ${grid}${xlab}
        <path d="${area}" fill="url(#g${cid})"/>
        ${refs}
        <path class="series" d="${line}"/>
        ${dots}
        <line class="xhair" y1="${T}" y2="${T + ph}" style="display:none"/>
        <circle class="xdot" r="4.5" style="display:none"/>
        <circle class="pin" r="6" style="display:none"/>
      </svg><div class="tip" style="display:none"></div></div>`;
  }

  function onChartMove(ev) {
    const el = ev.target.closest && ev.target.closest('.chart[data-cid]');
    document.querySelectorAll('.chart .tip').forEach((t) => { if (!el || !el.contains(t)) { t.style.display = 'none'; const c = t.parentElement; c.querySelector('.xhair').style.display = 'none'; c.querySelector('.xdot').style.display = 'none'; } });
    if (!el) return;
    const c = chartReg[el.dataset.cid];
    if (!c) return;
    const svg = el.querySelector('svg');
    const r = svg.getBoundingClientRect();
    const i = pickIndex(c, svg, ev);
    const p = c.pts[i];
    const px = c.x(i), py = c.y(p.close);
    const xh = el.querySelector('.xhair'); xh.setAttribute('x1', px); xh.setAttribute('x2', px); xh.style.display = '';
    const xd = el.querySelector('.xdot'); xd.setAttribute('cx', px); xd.setAttribute('cy', py); xd.style.display = '';
    const tip = el.querySelector('.tip');
    const vsAvg = c.avg ? ` · <span>${pct((p.close / c.avg - 1) * 100)} vs avg</span>` : '';
    const notes = (c.noteAt[i] || []).map((n) => `<div style="margin-top:4px;opacity:.9">${tradesOnNoteDay(n).map((g) => `<b>${g.side === 'BUY' ? 'Bought' : 'Sold'} ${g.quantity}${g.avg != null ? ` @ ${money(g.avg, c.ccy)}` : ''}</b> · `).join('')}${n.intent ? `<b>${INTENT_LABEL[n.intent]}</b> · ` : ''}${KIND_ICON[n.kind]} ${esc(n.body.slice(0, 80))}${n.body.length > 80 ? '…' : ''}</div>`).join('');
    tip.innerHTML = `${fmtDate(p.date)}<br><b>${money(p.close, c.ccy)}</b>${vsAvg}${notes}<div class="tip-hint">${c.noteAt[i] ? '✎ Click to edit, or add another note' : '💭 Click to add a note here'}</div>`;
    tip.style.display = '';
    tip.style.left = `${Math.max(70, Math.min(r.width - 70, (px * r.width) / c.w))}px`;
    tip.style.top = `${(py * r.height) / c.h - 10}px`;
  }
  document.addEventListener('pointermove', onChartMove);

  // ---------- click a chart point -> thought-bubble note ----------
  // Index under the pointer, snapped to a note dot within ~10px so dots are easy to hit.
  function pickIndex(c, svg, ev) {
    const i = chartIndexAt(c, svg, ev.clientX);
    const r = svg.getBoundingClientRect();
    const vx = ((ev.clientX - r.left) * c.w) / r.width, vy = ((ev.clientY - r.top) * c.h) / r.height;
    let best = null, bd = 11;
    for (const k of Object.keys(c.noteAt)) {
      const d = Math.hypot(c.x(+k) - vx, (c.y(c.pts[+k].close) - vy) * 0.6);
      if (d < bd) { bd = d; best = +k; }
    }
    return best ?? i;
  }
  function chartIndexAt(c, svg, clientX) {
    const r = svg.getBoundingClientRect();
    const vx = ((clientX - r.left) * c.w) / r.width;
    return Math.max(0, Math.min(c.pts.length - 1, Math.round(((vx - c.L) / c.pw) * (c.pts.length - 1))));
  }
  // Thought bubble at a chart point: pin a new note, or edit / delete the notes already on that day.
  function openBubble(el, c, i) {
    const svg = el.querySelector('svg');
    const r = svg.getBoundingClientRect();
    const p = c.pts[i];
    const px = r.left + (c.x(i) * r.width) / c.w + window.scrollX;
    const py = r.top + (c.y(p.close) * r.height) / c.h + window.scrollY;
    document.querySelectorAll('.chart .pin').forEach((x) => { x.style.display = 'none'; });
    const pin = el.querySelector('.pin'); pin.setAttribute('cx', c.x(i)); pin.setAttribute('cy', c.y(p.close)); pin.style.display = '';
    const W = 320;
    const left = Math.max(12, Math.min(document.documentElement.clientWidth - W - 12, px - W / 2));
    const above = py - window.scrollY > 300;
    const here = (c.noteAt[i] || []).map((n) => n.id);
    ui.bubble = { sym: c.sym, date: p.date, price: p.close, ccy: c.ccy, here, geo: { W, left, above, px, py } };
    if (here.length === 1) editState(here[0]); else if (here.length) ui.bubble.mode = 'list'; else newState();
    renderBubble();
  }
  const newState = () => Object.assign(ui.bubble, { mode: 'new', editId: null, body: '', intent: 'fyi', stance: 'neutral' });
  function editState(nid) {
    const n = db.notes.find((x) => x.id === nid);
    if (!n) return newState();
    Object.assign(ui.bubble, { mode: 'edit', editId: n.id, body: n.body, intent: n.intent || null, stance: n.stance || 'neutral' });
  }
  function renderBubble() {
    const b = ui.bubble; if (!b) return;
    const { W, left, above, px, py } = b.geo;
    const th = thesisBySym(b.sym);
    const head = `<div class="row between"><b>💭 ${esc(b.sym)} · ${fmtDate(b.date)}</b><span class="meta num">${money(b.price, b.ccy)}</span></div>`;
    let body;
    if (b.mode === 'list') {
      const notes = b.here.map((nid) => db.notes.find((n) => n.id === nid)).filter(Boolean);
      body = `<div class="intent-lbl">${notes.length} notes on this day</div>
        <div class="bubble-list">${notes.map((n) => `<div class="bubble-note">${intentTag(n)}<span class="grow">${esc(n.body.slice(0, 70))}${n.body.length > 70 ? '…' : ''}</span>
          <button class="btn ghost small" onclick="App.bubbleEdit('${esc(n.id)}')">Edit</button></div>`).join('')}</div>
        <div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn small secondary" onclick="App.closeBubble()">Close</button><button class="btn small primary" onclick="App.bubbleNew()">＋ Add a note here</button></div>`;
    } else {
      const editing = b.mode === 'edit';
      body = `${editing ? `<div class="meta" style="margin-top:4px">Editing your note${b.here.length > 1 ? ` · <a href="javascript:void 0" onclick="App.bubbleList()">all ${b.here.length} notes here</a>` : ''}</div>` : ''}
      <div class="intent-lbl">This note is about</div>
      <div class="seg full intent-seg" role="radiogroup" aria-label="Note type">${INTENTS.map(([k, l]) => `<button class="${k} ${k === b.intent ? 'on' : ''}" role="radio" aria-checked="${k === b.intent}" onclick="App.bubbleIntent('${k}')">${l}</button>`).join('')}</div>
      <textarea id="bubble-text" placeholder="What are you thinking at this point?" onkeydown="if((event.metaKey||event.ctrlKey)&&event.key==='Enter')App.saveBubble()">${esc(b.body)}</textarea>
      ${th ? `<div class="stance-seg">${seg([['strengthens', '＋ Stronger'], ['neutral', 'Neutral'], ['weakens', '－ Weaker']], b.stance, 'App.bubbleStance', true)}</div>` : editing ? '' : '<div class="meta">No thesis yet. The note is kept on this stock.</div>'}
      <div class="row" style="margin-top:10px">${editing ? '<button class="btn ghost small danger" onclick="App.deleteBubbleNote()">Delete</button>' : ''}<span class="meta grow">⌘↵ to save</span>
        <button class="btn small secondary" onclick="App.closeBubble()">Cancel</button><button class="btn small primary" onclick="App.saveBubble()">${editing ? 'Save changes' : 'Pin note'}</button></div>`;
    }
    $('#bubble').innerHTML = `<div class="bubble ${above ? 'above' : 'below'}" style="left:${left}px;top:${above ? py - 18 : py + 18}px;width:${W}px">
      <div class="bubble-tail" style="left:${px - left - 9}px"><i></i><i></i></div>${head}${body}</div>`;
    setTimeout(() => { const t = $('#bubble-text'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }, 0);
  }
  function closeBubble() { ui.bubble = null; $('#bubble').innerHTML = ''; document.querySelectorAll('.chart .pin').forEach((x) => { x.style.display = 'none'; }); }
  // capture phase so a click on a card's chart opens the bubble instead of opening the stock page
  document.addEventListener('click', (ev) => {
    if (ev.target.closest('.bubble')) return;
    const el = ev.target.closest('.chart[data-cid]');
    if (!el) { if (ui.bubble) closeBubble(); return; }
    const c = chartReg[el.dataset.cid]; if (!c) return;
    ev.stopPropagation(); ev.preventDefault();
    openBubble(el, c, pickIndex(c, el.querySelector('svg'), ev));
  }, true);
  window.addEventListener('resize', () => ui.bubble && closeBubble());

  const chartLegend = (detailed, extra = '') => `<div class="legend"><span><i></i>Closing price</span><span><i class="avg"></i>Your average</span><span><i class="trig"></i>Price trigger</span>${detailed ? '<span><i class="dot buy"></i>Buy note</span><span><i class="dot sell"></i>Sell note</span><span><i class="dot fyi"></i>FYI note</span><span><i class="dot"></i>Other note</span>' : ''}<span class="meta">${API ? (feed.symbols.size ? `Prices: Tiingo, end of day (latest close ${fmtDate(feed.asOf)})` : 'No prices stored yet') : 'Mock market-data feed'}</span>${extra}</div>`;

  // ---------- shared pieces ----------
  const triggerCard = (t, { showSymbol = false, actions = true } = {}) => {
    const ccy = ccyOf(t.symbol);
    const when = t.params.review_on ? `Review ${rel(t.params.review_on)}` : t.params.expected_on ? `Expected ${rel(t.params.expected_on)}` : t.params.level ? `Level ${money(t.params.level, ccy)}` : '';
    const proposed = t.status === 'proposed';
    const note = t.origin_note_id && db.notes.find((n) => n.id === t.origin_note_id);
    return `<div class="card ${proposed ? 'ai' : ''}"><div class="trigger"><div class="tic">${typeIcon(t.type, t.symbol)}</div><div class="grow">
      ${proposed ? '<div class="ai-tag">✦ AI PROPOSED</div>' : ''}
      <b>${showSymbol ? `${t.symbol} · ` : ''}${esc(t.label)}</b>
      <div class="meta" style="margin-top:3px">${TYPE_LABEL[t.type]}${when ? ' · ' + when : ''}</div>
      <div class="row wrap" style="margin-top:6px">${RUNS_ON[t.runs_on]} <span class="pill ${t.status}">${t.status}</span></div>
      ${t.ai_reason ? `<p style="font-size:13px">${esc(t.ai_reason)}</p>` : ''}
      ${note ? `<div class="meta" style="margin-top:6px">From your note: “${esc(note.body.slice(0, 80))}…”</div>` : ''}
      ${actions && proposed ? `<div class="row" style="margin-top:10px"><button class="btn small primary" onclick="App.confirmTrigger('${t.id}')">Confirm</button><button class="btn small secondary" onclick="App.dismissTrigger('${t.id}')">Dismiss</button></div>` : ''}
      ${actions && t.status === 'active' ? `<button class="btn ghost small" style="padding-left:0;margin-top:4px" onclick="App.dismissTrigger('${t.id}')">Turn off</button>` : ''}
    </div></div></div>`;
  };

  const connLine = (c) => {
    if (c.status === 'disconnected') return `${BROKERS[c.broker].name} · not connected`;
    if (c.method === 'manual_upload') return `${BROKERS[c.broker].name} · uploaded ${rel(c.last_synced_at)}${isStale(c) ? ' <span style="color:var(--amber)">⚠</span>' : ''}`;
    return `${BROKERS[c.broker].name} · synced ${rel(c.last_synced_at)}`;
  };

  function sidebar(active) {
    const n = unreviewed().length + pendingSync().length;
    const proposed = db.triggers.filter((t) => t.status === 'proposed').length;
    const brokerAlert = db.connections.filter(isStale).length;
    const item = (key, ic, label, badge) => `<a href="#/${key}" class="${active === key ? 'on' : ''}"><span class="ic">${ic}</span>${label}${badge ? `<span class="badge">${badge}</span>` : ''}</a>`;
    return `<aside class="side">
      <div class="brandmark"><div class="logo">IB</div>Investor Buddy</div>
      ${API && window.IBProfile && window.IBProfile.current ? `<div class="profile-slot">${window.IBProfile.chipHTML()}</div>` : ''}
      <nav>${item('home', '▦', 'Hub')}${item('notes', '💭', 'Notes')}${item('triggers', '⚑', 'Triggers', proposed)}${item('inbox', '✉', 'Inbox', n)}${item('brokers', '⇄', 'Brokers', brokerAlert ? '!' : '')}${item('account', '◉', 'Account')}</nav>
      <div class="foot">
        ${API ? '' : `<div><b style="color:var(--ink-2)">${esc(db.user.name)}</b></div>`}
        ${db.connections.map((c) => `<div>${connLine(c)}</div>`).join('')}
        <div>USD at ${inr(db.fx.USDINR)}</div>
        ${API ? `<div style="margin-top:10px"><span class="liveflag">DATABASE</span></div>
        <button class="reset" onclick="App.reload()">↻ Reload from database</button>`
        : `<div style="margin-top:10px"><span class="mockflag">MOCK DATA</span></div>
        <button class="reset" onclick="App.reset()">Reset mock data</button>`}
      </div></aside>`;
  }

  // ---------- screens ----------
  const screens = {};

  screens.login = () => `
    <div class="login">
      <div class="hero">
        <div class="logo">IB</div>
        <h1>Remember why you bought.</h1>
        <p>Investor Buddy keeps the reason behind every stock you own, in India and the US, and tells you when that reason breaks.</p>
        <div class="feat">
          <div><span>✎</span><span>Write the why when you buy</span></div>
          <div><span>⚑</span><span>Triggers built from your own words</span></div>
          <div><span>↺</span><span>Your thesis comes back when a trigger fires</span></div>
          <div><span>⇄</span><span>Zerodha, INDmoney and Vested in one place</span></div>
        </div>
      </div>
      <div class="panel"><div class="box">
        <h2>Sign in</h2>
        <p class="meta" style="font-size:14px;margin:0 0 22px">Create an Investor Buddy account, then connect your brokers.</p>
        <button class="btn secondary block" style="padding:12px" onclick="App.login()">Continue with Google</button>
        <input type="text" placeholder="you@example.com" style="margin-top:14px">
        <button class="btn primary block" style="padding:12px;margin-top:8px" onclick="App.login()">Continue with email</button>
        <div class="notice">After sign-in, connect Zerodha (Kite Connect), INDmoney (API) or upload Vested holdings (CSV). Investor Buddy never places orders and never recommends stocks. <span class="mockflag">MOCK</span></div>
      </div></div>
    </div>`;

  // ----- dashboard -----
  // Shown when a chart's range reaches further back than the stored history (API mode can fetch more from Tiingo).
  function historyNotice(key) {
    const sym = symOfKey(key);
    const { range, custom } = rangeOf(key);
    const w = rangeWindow((db.prices[sym] || {}).candles || [], range, custom);
    if (!w.pts || !w.short) return '';
    const y = yearsFor(w.from);
    const btn = API && hub.marketData && isLive(sym)
      ? `<button class="btn small secondary" onclick="event.stopPropagation();App.loadHistory('${esc(sym)}', ${y})">Load ${y} year${y > 1 ? 's' : ''} from Tiingo</button>` : '';
    return `<div class="histnote meta">Prices stored from ${fmtDate(w.first)} only.${btn ? '' : API ? ' Tiingo may not have older data.' : ''} ${btn}</div>`;
  }

  screens.home = () => {
    if (API && hub.loading) return '<div class="page"><div class="pagehead"><div><h1>Hub</h1></div></div><div class="card"><div class="empty">Loading your Hub from the database…</div></div></div>';
    if (API && hub.error) return `<div class="page"><div class="pagehead"><div><h1>Hub</h1></div></div><div class="card errbox"><h3>Couldn’t load your Hub</h3><p>${esc(hub.error)}</p><button class="btn secondary" onclick="App.reload()">Try again</button></div></div>`;
    const inbox = unreviewed();
    const all = positions();
    // Totals in US dollars over the whole portfolio (every holding, whether or not it is on the Hub).
    // Invested: each lot at its import exchange rate. Current value: today's price at today's rate;
    // holdings with no live price (e.g. NSE/BSE, which Tiingo doesn't cover) count at cost so both totals cover the same stocks.
    let invested = 0, value = 0;
    const unpriced = [];
    all.forEach((p) => {
      invested += p.costUSD;
      const q = quote(p.symbol);
      if (q) value += q.value / rateNow(p.currency); else { value += p.costUSD; unpriced.push(p.symbol); }
    });
    const pnl = value - invested;
    const pnlPct = invested ? (pnl / invested) * 100 : 0;
    const hasINR = all.some((p) => p.currency === 'INR');
    const needs = (p) => { const th = p.thesis_id && thesisById(p.thesis_id); return p.held && (!th || th.status !== 'intact'); };
    const items = tracked(); // only the stocks added to the Hub
    const attention = items.filter(needs);
    const offHub = all.filter((p) => !isWatched(p.symbol));

    const list = items.filter((p) => {
      const th = thesisBySym(p.symbol);
      if (ui.market !== 'all' && p.market !== ui.market) return false;
      if (ui.broker !== 'all' && !p.lots.some((l) => l.broker === ui.broker)) return false;
      if (ui.filter === 'attention') return needs(p);
      if (ui.filter === 'nothesis') return !th || th.status === 'closed';
      if (ui.filter === 'watch') return !p.held;
      if (ui.filter === 'held') return p.held;
      return true;
    });

    const card = (p) => {
      const th = thesisBySym(p.symbol);
      const open = th && th.status !== 'closed' ? th : null;
      const q = quote(p.symbol);
      return `<div class="card tap stock-card" onclick="App.openStock('${p.symbol}')">
        <button class="card-x" title="Remove from Hub" aria-label="Remove ${p.symbol} from Hub" onclick="event.stopPropagation();App.removeFromDashboard('${p.symbol}')">✕</button>
        <div class="head"><span class="sym">${p.symbol}</span><span class="meta">${p.exchange}${p.held ? ` · ${p.quantity} sh` : ''}</span><span class="grow"></span>
          ${!p.held ? '<span class="pill app">Watching</span>' : ''}
          ${open ? `<span class="pill ${open.status}">${STATUS_LABEL[open.status]}</span>` : p.held ? '<span class="pill proposed">No thesis yet</span>' : ''}</div>
        ${q ? `<div class="px"><b>${money(q.ltp, p.currency)}</b><span class="${cls(q.day)} num">${arrow(q.day)} ${pct(q.dayPct)} ${isLive(p.symbol) ? priceWhen(p.symbol, q) : 'today'}</span><span class="grow"></span>
          ${p.held ? `<span class="meta">P&amp;L <span class="${cls(q.pnl)} num" style="font-weight:600">${pct(q.pnlPct)}</span></span>` : '<span class="meta">Not held</span>'}</div>` : `<div class="px meta">No live price${p.held ? ` · cost ${money0(p.costUSD, 'USD')}` : ''}</div>`}
        ${(db.prices[p.symbol] || {}).candles?.length > 1 ? `${rangeControl(`hub:${p.symbol}`, { small: true })}${historyNotice(`hub:${p.symbol}`)}` : ''}
        ${chart(p.symbol, { ...rangeOf(`hub:${p.symbol}`), w: 560, h: 220 })}
      </div>`;
    };

    const table = `<table class="tbl"><thead><tr><th>Stock</th><th>Broker</th><th>Thesis</th><th class="r">Qty</th><th class="r">Avg</th><th class="r">Price</th><th class="r">Today</th><th class="r">P&amp;L</th><th class="r">Value ($)</th><th>Next trigger</th><th></th></tr></thead><tbody>
      ${list.map((p) => { const th = thesisBySym(p.symbol); const open = th && th.status !== 'closed' ? th : null; const q = quote(p.symbol); const nx = open && nextTrigger(open.id);
        return `<tr class="tap" onclick="App.openStock('${p.symbol}')"><td><b>${p.symbol}</b><div class="meta">${p.exchange}</div></td><td>${p.held ? p.lots.map((l) => brokerPill(l.broker)).join(' ') : '<span class="pill app">Watching</span>'}</td>
        <td>${open ? `<span class="pill ${open.status}">${STATUS_LABEL[open.status]}</span>` : '<span class="pill proposed">No thesis</span>'}</td>
        <td class="r">${p.held ? p.quantity : '—'}</td><td class="r">${p.held ? money(p.average_price, p.currency) : '—'}</td><td class="r">${q ? money(q.ltp, p.currency) : '—'}</td><td class="r ${q ? cls(q.day) : ''}">${q ? `${arrow(q.day)} ${pct(q.dayPct)}` : '—'}</td>
        <td class="r ${q && p.held ? cls(q.pnl) : ''}">${q && p.held ? `${signed(q.pnl, p.currency)} (${pct(q.pnlPct)})` : '—'}</td><td class="r">${p.held ? (q ? money0(q.value / rateNow(p.currency), 'USD') : `<span class="meta" title="No live price: at cost">${money0(p.costUSD, 'USD')}*</span>`) : '—'}</td><td class="meta">${nx ? `${esc(nx.t.label)} ${rel(nx.at)}` : '—'}</td>
        <td class="r"><button class="btn ghost small" onclick="event.stopPropagation();App.openNote('${p.symbol}')">+ Note</button><button class="btn ghost small" title="Remove from Hub" onclick="event.stopPropagation();App.removeFromDashboard('${p.symbol}')">✕</button></td></tr>`; }).join('')}
      </tbody></table>`;

    const fxText = !hasINR ? '' : db.fx.source === 'import' ? `₹${db.fx.USDINR} per $ from your latest import`
      : db.fx.as_of ? `₹${db.fx.USDINR} per $ (${API ? 'fx_rates' : 'FX feed'}, ${rel(db.fx.as_of)})` : `₹${db.fx.USDINR} per $ (default; set FX_USDINR on the server)`;
    const kpis = all.length ? `<div class="kpis">
        <div class="kpi"><div class="lbl">Invested</div><div class="val">${money0(invested, 'USD')}</div><div class="sub">${all.length} holding${all.length === 1 ? '' : 's'}</div></div>
        <div class="kpi"><div class="lbl">Current value</div><div class="val">${money0(value, 'USD')}</div><div class="sub ${cls(pnl)}">${signed(pnl, 'USD')} (${pct(pnlPct)})</div></div>
        <div class="kpi ${inbox.length ? 'tap fired' : ''}" ${inbox.length ? `onclick="App.go('#/inbox')"` : ''}><div class="lbl">Triggers fired</div><div class="val">${inbox.length}</div>
          <div class="sub">${inbox.length ? `${inbox.map((e) => e.symbol).join(', ')} · review ›` : 'Nothing to review'}</div></div>
      </div>
      <div class="meta" style="margin:-10px 2px 16px">In US dollars, for all your holdings (not only those on the Hub).${hasINR ? ` Rupee holdings: invested at the exchange rate in your import${API ? '' : ' (or today’s rate)'}, current value at ${fxText}.` : ''}${unpriced.length ? ` ${unpriced.length === 1 ? `${unpriced[0]} has` : `${unpriced.length} holdings have`} no live price and ${unpriced.length === 1 ? 'is' : 'are'} counted at cost${unpriced.length > 1 ? ` (${unpriced.slice(0, 6).join(', ')}${unpriced.length > 6 ? '…' : ''})` : ''}.` : ''}</div>` : '';

    const brokerOpts = [['all', 'All brokers'], ...db.connections.filter((c) => c.status !== 'disconnected').map((c) => [c.broker, BROKERS[c.broker].name])];
    const emptyHub = !items.length;
    return `<div class="page">
      <div class="pagehead"><div><h1>Hub</h1></div>
        <div class="actions">${API ? '<a class="btn secondary" href="/">⤒ Import portfolio CSV</a><a class="btn secondary" href="/market.html">📈 Market data</a>'
          : `<button class="btn secondary" onclick="App.go('#/upload/vested')">⤒ Upload Vested holdings</button><button class="btn secondary" onclick="App.syncNow()">↻ Sync brokers</button>`}<button class="btn primary" onclick="App.openAddStock()">＋ Add stock</button></div></div>
      ${kpis}
      ${emptyHub ? `<div class="card onboard"><h3>Your Hub is empty</h3>
        ${all.length ? `<p>You have ${all.length} holding${all.length === 1 ? '' : 's'}${API ? ' in the database' : ''}. Only stocks you add appear on the Hub, so choose the ones you want to follow.</p>
          <button class="btn primary" onclick="App.openAddStock()">＋ Add from your holdings</button>`
        : `<p>Nothing is in the database for you yet. Two ways to fill it:</p>
        <ol><li><a href="/"><b>Import your portfolio</b></a> from a CSV, then add the holdings you want to follow to the Hub.</li>
        <li><a href="/market.html"><b>Add US stocks</b></a> on the Market data page to pull their prices from Tiingo${hub.marketData ? '' : ' (start the server with <code>TIINGO_API_KEY</code> set)'}.</li></ol>`}
        ${API ? '<button class="btn ghost small" onclick="App.reload()">↻ Reload</button>' : ''}</div>` : `
      <div class="toolbar">
        ${seg([['all', `All (${items.length})`], ['held', `Held (${items.filter((p) => p.held).length})`], ['attention', `Needs attention (${attention.length})`], ['nothesis', 'No thesis'], ['watch', `Watching (${items.filter((p) => !p.held).length})`]], ui.filter, 'App.setFilter')}
        ${seg([['all', 'All markets'], ['IN', 'India'], ['US', 'US']], ui.market, 'App.setMarket')}
        <select style="width:auto" onchange="App.setBroker(this.value)">${brokerOpts.map(([k, l]) => `<option value="${k}" ${ui.broker === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <span class="spacer"></span>
        ${seg([['grid', '▦ Charts'], ['table', '☰ Table']], ui.view, 'App.setView')}
      </div>
      ${offHub.length ? `<div class="meta" style="margin:0 2px 10px">${offHub.length} of your holdings ${offHub.length === 1 ? 'isn’t' : 'aren’t'} on the Hub. <a href="javascript:void 0" onclick="App.openAddStock()">Add holdings</a></div>` : ''}
      ${list.length ? (ui.view === 'grid' ? `${chartLegend(true, '<span class="hint">💭 Click any point on a chart to pin a note</span>')}<div class="grid" style="margin-top:12px">${list.map(card).join('')}${ui.filter === 'all' ? `<button class="card add-card" onclick="App.openAddStock()"><span>＋</span>Add a stock to your Hub<div class="meta">${API ? 'Pick from your holdings, or find a new US stock on Market data.' : 'Pick from your holdings, or search India and US stocks.'} You don’t need to own it.</div></button>` : ''}</div>` : table) : '<div class="card"><div class="empty">Nothing matches these filters.</div></div>'}`}
    </div>`;
  };

  // ----- capture the why (new buy / added / sold) -----
  const EXAMPLES = {
    TRENT: 'Zudio is opening stores fast in tier-2 cities and every store is profitable early. Would rethink if store additions slow down or margins drop below 15%.',
    AMZN: 'AWS growth is picking up again with AI demand and retail margins keep improving. Would rethink if AWS growth falls under 15%.',
  };
  const DRAFTS = {
    TRENT: { summary: 'Fast, profitable store expansion (Zudio) in tier-2 cities drives long growth.', assumptions: ['Store additions keep pace in tier-2 and tier-3 cities', 'New stores turn profitable within a year', 'Value fashion demand stays strong'], change_my_mind: ['Store additions slow down for two quarters', 'Operating margin falls below 15%'], horizon: '3–5 years' },
    AMZN: { summary: 'AWS re-accelerates on AI demand while retail margins expand.', assumptions: ['AWS growth stays above 15%', 'Retail operating margin keeps rising', 'AI capex is matched by AWS revenue'], change_my_mind: ['AWS growth below 15% for two quarters', 'Retail margin falls back'], horizon: '3–5 years' },
  };
  const exampleFor = (se) => EXAMPLES[se.symbol] || (se.type === 'SELL' ? 'Taking some profit; the thesis is mostly played out at this price.' : 'Added more because the latest results backed up my thesis.');

  screens.capture = (seId) => {
    const se = db.sync_events.find((s) => s.id === seId);
    if (!se || se.status !== 'pending') return `<div class="page narrow"><div class="empty"><div class="big">✓</div>No pending trades to explain.<br><br><a href="#/home">Back to Hub</a></div></div>`;
    const th = thesisBySym(se.symbol);
    const open = th && th.status !== 'closed';
    if (se.type === 'SELL' && !open) return `<div class="page narrow"><div class="card"><div class="empty"><div class="big">✓</div>You sold ${se.symbol} on ${BROKERS[se.broker].name}. There was no thesis for it, so there’s nothing to update.<br><br><button class="btn primary" onclick="App.dismissSync('${se.id}')">OK</button></div></div></div>`;
    const mode = se.type === 'SELL' ? 'sell' : open ? 'add' : 'new';
    const watch = se.type === 'WATCH';
    const manual = watch || se.type === 'THESIS';
    if (!ui.capture || ui.capture.seId !== seId) ui.capture = { seId, mode, step: 1, text: '', recording: false, draft: null, proposals: [], stance: mode === 'sell' ? 'weakens' : 'strengthens' };
    const c = ui.capture;
    const ccy = se.currency;
    const verb = watch ? 'You’re watching' : se.type === 'THESIS' ? 'Why you own' : { new: 'You bought', add: 'You added', sell: 'You sold' }[mode];
    const head = `<div class="crumb"><a href="#/home">Hub</a> / ${manual ? `<a href="#/stock/${se.symbol}">${se.symbol}</a> / Write a thesis` : 'Capture the why'}</div>
      <div class="pagehead"><div><div class="row"><h1>${verb} ${se.symbol}</h1>${se.broker ? brokerPill(se.broker) : '<span class="pill app">Not held</span>'}</div><div class="sub">${watch ? `${esc(inst(se.symbol).name)} · ${se.exchange}. Write why before you buy; it becomes your thesis if you do.` : se.type === 'THESIS' ? `You hold ${se.quantity} shares at ${money(se.price, ccy)} average. Write down why.`
        : `${se.quantity} shares${se.price ? ` at ${money(se.price, ccy)}` : ''} · found in ${se.source === 'upload' ? `your ${BROKERS[se.broker].name} upload` : `today’s ${BROKERS[se.broker].name} sync`}`}</div></div></div>
      ${mode === 'new' ? `<div class="steps">${[1, 2, 3].map((n) => `<div class="${c.step >= n ? 'on' : ''}"></div>`).join('')}</div>` : ''}`;
    let body;
    const input = (q, ph) => `<div class="card"><h3>${q}</h3><p>One line is enough, or record a voice note.${mode === 'new' ? ' AI will turn it into a thesis you can edit.' : ''}</p>
        <div class="row" style="margin-top:14px;align-items:flex-start"><textarea id="why" placeholder="${ph}" oninput="App.setCaptureText(this.value)">${esc(c.text)}</textarea>
        <button class="mic ${c.recording ? 'rec' : ''}" title="Record a voice note" onclick="App.recordVoice()">🎙</button></div>
        ${mode !== 'new' ? `<label class="lbl">How does this relate to your thesis?</label>${seg([['strengthens', 'Thesis is stronger'], ['neutral', 'No change'], ['weakens', 'Thesis is weaker']], c.stance, 'App.captureStance')}` : ''}
        <div class="row between" style="margin-top:14px"><button class="btn ghost small" onclick="App.useExample()">Use example text</button>
          <div class="row"><button class="btn secondary" onclick="App.skipCapture()">${manual ? 'Cancel' : 'Remind me later'}</button>
          ${mode === 'new' ? `<button class="btn primary" id="draftbtn" ${c.text.trim() ? '' : 'disabled'} onclick="App.draftThesis()">Draft my thesis ✦</button>`
            : `<button class="btn primary" onclick="App.saveTradeNote()">Save to ${se.symbol} record</button>`}</div></div></div>`;
    if (mode === 'add') {
      body = `<div class="card"><div class="meta">Your thesis · ${fmtDate(th.created_at)}</div><h3 style="margin-top:6px">${esc(th.summary)}</h3></div>` + input(`Why did you add more ${se.symbol}?`, 'e.g. Latest results backed up my thesis, so I added.');
    } else if (mode === 'sell') {
      const p = position(se.symbol);
      body = `<div class="card"><div class="meta">Your thesis · ${fmtDate(th.created_at)}</div><h3 style="margin-top:6px">${esc(th.summary)}</h3>
        <p>${p ? `You still hold ${p.quantity} shares, so the thesis stays open.` : 'You no longer hold any shares, so the thesis will be closed. Its history is kept.'}</p></div>` + input(`Why did you sell ${se.symbol}?`, 'e.g. Change-my-mind condition met: margins fell below my line.');
    } else if (c.step === 1) {
      body = input(watch ? `Why are you interested in ${se.symbol}?` : `Why did you buy ${se.symbol}?`, 'e.g. Store expansion in smaller cities, strong unit economics…');
    } else if (c.step === 2) {
      const d = c.draft;
      body = `<div class="card ai"><div class="ai-tag">✦ AI DRAFT · EDIT ANYTHING</div><p style="color:var(--ink)">Built from your words: “${esc(c.text)}”</p></div>
        <div class="card"><label class="lbl" style="margin-top:0">Thesis in one line</label>
        <textarea style="min-height:56px" oninput="App.editDraft('summary', this.value)">${esc(d.summary)}</textarea>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">
          <div><label class="lbl">What has to stay true (one per line)</label><textarea oninput="App.editDraft('assumptions', this.value)">${esc(d.assumptions.join('\n'))}</textarea></div>
          <div><label class="lbl">What would change my mind (one per line)</label><textarea oninput="App.editDraft('change_my_mind', this.value)">${esc(d.change_my_mind.join('\n'))}</textarea></div>
        </div>
        <label class="lbl">Holding horizon</label>${seg(['6–12 months', '1–2 years', '3–5 years', '5+ years'].map((x) => [x, x]), d.horizon, 'App.setHorizon')}
        <div class="row" style="justify-content:flex-end;margin-top:18px"><button class="btn secondary" onclick="App.captureStep(1)">Back</button><button class="btn primary" onclick="App.captureStep(3)">Next: triggers</button></div></div>`;
    } else {
      body = `<div class="card ai"><div class="ai-tag">✦ SUGGESTED TRIGGERS</div><p style="color:var(--ink)">From your thesis. Nothing is set until you turn it on. Triggers only notify you; they never trade.</p></div>
        ${c.proposals.map((p, i) => `<div class="card"><div class="trigger"><div class="tic">${TYPE_ICON[p.type]}</div>
          <div class="grow"><b>${esc(p.label)}</b><div class="meta" style="margin-top:3px">${TYPE_LABEL[p.type]} · ${esc(p.why)}</div><div style="margin-top:6px">${RUNS_ON[p.type === 'time' ? 'scheduler' : p.type === 'event' ? 'event_feed' : marketOf(se.exchange) === 'IN' && live('zerodha') ? 'kite_alert' : 'price_watch']}</div></div>
          <label class="row meta"><input type="checkbox" style="width:18px;height:18px" ${p.on ? 'checked' : ''} onchange="App.toggleProposal(${i})"> Turn on</label></div></div>`).join('')}
        <div class="row" style="justify-content:flex-end;margin-top:6px"><button class="btn secondary" onclick="App.captureStep(2)">Back</button><button class="btn primary" onclick="App.saveCapture()">Save thesis</button></div>`;
    }
    return `<div class="cols page" style="max-width:1180px"><div>${head}${body}</div>
      <div class="sticky" style="padding-top:62px"><div class="card"><div class="row between"><h3>${se.symbol}</h3><span class="meta">${se.exchange} · last 6 months</span></div>${chart(se.symbol, { range: '6M', w: 360, h: 160 })}
      <div class="meta" style="margin-top:6px">Prices from licensed feed.${se.broker ? ` Trade in ${BROKERS[se.broker].app}.` : ''}</div></div></div></div>`;
  };

  // ----- stock record -----
  screens.stock = (sym) => {
    const p = position(sym);
    const th0 = thesisBySym(sym);
    if (!p && !th0 && !isWatched(sym) && !db.prices[sym]) return `<div class="page"><div class="empty">Unknown stock.</div></div>`;
    const th = th0 && (th0.status !== 'closed' || !p) ? th0 : null; // a new buy after a closed thesis starts fresh
    const q = quote(sym);
    const ccy = ccyOf(sym);
    const i = inst(sym);
    const notes = notesFor(sym);
    const trigs = th ? triggersOf(th.id).filter((t) => t.status !== 'dismissed') : [];
    const se = pendingSync().find((x) => x.symbol === sym);
    const startCta = (label) => `<button class="btn primary" onclick="${se ? `App.go('#/capture/${se.id}')` : `App.startThesis('${sym}')`}">✎ ${label}</button>`;
    const tabs = [['thesis', 'Thesis'], ['notes', `Notes (${notes.length})`], ['triggers', `Triggers (${trigs.length})`], ['history', 'History']];
    let body = '';
    if (ui.stockTab === 'thesis') {
      body = th ? `<div class="card"><div class="row between"><span class="meta">Thesis · ${th.horizon} · written ${fmtDate(th.created_at)}</span><span class="pill ${th.status}">${STATUS_LABEL[th.status]}</span></div>
          <h3 style="margin-top:8px;font-size:17px;line-height:1.35">${esc(th.summary)}</h3><p style="font-style:italic">“${esc(th.raw_reason)}”</p></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <div class="card"><h3>What has to stay true</h3><ul class="clean">${th.assumptions.map((a) => `<li><span>✓</span><span class="grow">${esc(a)}</span></li>`).join('')}</ul></div>
          <div class="card"><h3>What would change my mind</h3><ul class="clean">${th.change_my_mind.map((a) => `<li><span>✕</span><span class="grow">${esc(a)}</span></li>`).join('')}</ul></div>
        </div>
        ${th.status !== 'closed' ? `<button class="btn secondary" onclick="App.reviseThesis('${sym}')">Revise thesis</button>` : ''}`
        : `<div class="card"><div class="empty"><div class="big">✎</div>${p ? `No thesis for ${sym} yet. Write down why you bought it.` : `You’re watching ${sym}. Write down why, before you buy. It becomes your thesis if you do.`}<br><br>${startCta(p ? 'Write why you bought' : 'Write why you’re watching')}</div></div>`;
    } else if (ui.stockTab === 'notes') {
      body = notes.length ? `<div class="timeline">${notes.map((n) => noteCard(n)).join('')}</div>` : '<div class="empty">No notes yet. Use the box above, or click the chart.</div>';
    } else if (ui.stockTab === 'triggers') {
      const order = { proposed: 0, fired: 1, active: 2 };
      body = th ? `<button class="btn primary" style="margin-bottom:14px" onclick="App.openNewTrigger('${sym}')">+ New trigger</button>` + trigs.sort((a, b) => order[a.status] - order[b.status]).map((t) => triggerCard(t)).join('')
        : `<div class="card"><div class="empty">Triggers check your thesis, so write one first.<br><br>${startCta(p ? 'Write why you bought' : 'Write why you’re watching')}</div></div>`;
    } else {
      const items = th ? [
        ...db.decisions.filter((d) => d.thesis_id === th.id).map((d) => ({ at: d.created_at, cls: 'decision', html: `<b>${DECISION_LABEL[d.decision]}</b><p>${esc(d.comment || '')}</p>` })),
        ...db.trigger_events.filter((e) => e.thesis_id === th.id).map((e) => ({ at: e.fired_at, cls: 'weakens', html: `<b>Trigger fired</b><p>${esc(e.fired_detail)}</p>` })),
        { at: th.created_at, cls: 'strengthens', html: `<b>Thesis written</b><p>${esc(th.summary)}</p>` },
      ].sort((a, b) => b.at.localeCompare(a.at)) : [];
      body = items.length ? `<div class="timeline">${items.map((x) => `<div class="tl-item ${x.cls}"><div class="card"><div class="meta">${fmtDate(x.at)}</div>${x.html}</div></div>`).join('')}</div>` : '<div class="empty">Nothing yet.</div>';
    }
    const active = trigs.filter((t) => t.status === 'active');
    const open = th ? db.trigger_events.filter((e) => e.thesis_id === th.id && e.status === 'unreviewed') : [];
    const w = db.dashboard.watchlist.find((x) => x.symbol === sym);

    const positionCard = p ? `<div class="card"><h3>Position</h3><ul class="clean">
        ${p.lots.map((l) => `<li><span class="grow">${brokerPill(l.broker)}<div class="meta" style="margin-top:4px">${l.quantity} sh @ ${money(l.average_price, ccy)} · since ${fmtDate(l.first_bought_on)}</div></span><span class="num">${q ? money0(l.quantity * q.ltp, ccy) : ''}</span></li>`).join('')}
        <li><span class="grow">Total quantity</span><span class="num">${p.quantity}</span></li>
        <li><span class="grow">Average price</span><span class="num">${money(p.average_price, ccy)}</span></li>
        ${q ? `<li><span class="grow">Current value</span><span class="num">${money0(q.value, ccy)}${ccy !== 'USD' ? `<div class="meta">≈ ${money0(q.value / rateNow(ccy), 'USD')}</div>` : ''}</span></li>
        <li><span class="grow">Unrealised P&amp;L</span><span class="num ${cls(q.pnl)}">${signed(q.pnl, ccy)} (${pct(q.pnlPct)})</span></li>` : ''}
      </ul><div class="notice">Holdings from ${p.lots.map((l) => `${BROKERS[l.broker].name} (${conn(l.broker).method === 'manual_upload' ? `upload, ${rel(conn(l.broker).last_synced_at)}` : 'API'})`).join(', ')}. ${API ? 'Price from Tiingo (end of day).' : 'Price from licensed feed.'}</div></div>`
      : `<div class="card"><h3>Position</h3><p>${th0 && th0.status === 'closed' ? 'You no longer hold this stock. The thesis is kept for your records.' : `You don’t hold ${sym}.${w ? ` On your watchlist since ${fmtDate(w.added_at)}.` : ''}`}</p></div>`;
    const onDash = isWatched(sym);

    return `<div class="page">
      <div class="crumb"><a href="#/home">Hub</a> / ${sym}</div>
      <div class="pagehead"><div><div class="row"><h1>${sym}</h1>${th ? `<span class="pill ${th.status}">${STATUS_LABEL[th.status]}</span>` : ''}${!p ? '<span class="pill app">Watching</span>' : ''}</div>
        <div class="sub">${esc(i.name)} · ${i.exchange}${th ? ` · ${esc(th.summary)}` : ''}</div></div>
        <div class="actions">${th ? `<button class="btn secondary" onclick="App.go('#/brief/${sym}')">What changed? ✦</button><button class="btn secondary" onclick="App.openNewTrigger('${sym}')">+ Trigger</button>` : ''}
          ${onDash ? `<button class="btn ghost" onclick="App.removeFromDashboard('${sym}')">Remove from Hub</button>` : `<button class="btn secondary" onclick="App.addToDashboard('${sym}')">＋ Add to Hub</button>`}
          ${brokerButtons(sym)}</div></div>
      ${open.map((e) => `<div class="banner amber" onclick="App.go('#/review/${e.id}')" style="margin-bottom:14px"><div class="ic">⚑</div><div class="grow"><b>Trigger fired ${rel(e.fired_at)}</b><span>${esc(e.fired_detail)} Review it against your thesis.</span></div><div>›</div></div>`).join('')}
      <div class="card">
        <div class="row">${q ? `<b style="font-size:24px" class="num">${money(q.ltp, ccy)}</b><span class="${cls(q.day)} num">${arrow(q.day)} ${money(Math.abs(q.day), ccy)} (${pct(q.dayPct)}) ${isLive(sym) ? priceWhen(sym, q, ' close') : 'today'}</span>` : ''}<span class="grow"></span>
          ${rangeControl(`stock:${sym}`)}</div>
        ${historyNotice(`stock:${sym}`)}
        ${chart(sym, { ...rangeOf(`stock:${sym}`), w: 1000, h: 300, detailed: true })}
        ${chartLegend(true)}
        <div class="quick-note">
          <span class="qn-ic">💭</span>
          <input type="text" id="qn" placeholder="Add a thought about ${sym}…  (or click any point on the chart to pin it to that day)" onkeydown="if(event.key==='Enter')App.quickNote('${sym}')">
          <button class="btn primary small" onclick="App.quickNote('${sym}')">Add note</button>
          <button class="btn ghost small" title="Link, screenshot or voice note" onclick="App.openNote('${sym}')">More…</button>
        </div>
      </div>
      <div class="cols" style="margin-top:8px">
        <div><div class="tabs">${tabs.map(([k, l]) => `<button class="${ui.stockTab === k ? 'on' : ''}" onclick="App.stockTab('${k}')">${l}</button>`).join('')}</div>${body}</div>
        <div class="sticky">${positionCard}
          ${th ? `<div class="card"><div class="row between"><h3>Active triggers</h3><button class="btn ghost small" onclick="App.stockTab('triggers')">All ›</button></div>
            <ul class="clean">${active.length ? active.map((t) => `<li><span>${typeIcon(t.type, sym)}</span><span class="grow">${esc(t.label)}<div class="meta">${RUNS_ON_TEXT[t.runs_on]}</div></span></li>`).join('') : '<li class="meta">None</li>'}</ul></div>` : ''}
        </div>
      </div>
    </div>`;
  };

  // ----- what-changed brief -----
  const briefBlock = (b) => `
    <div class="card ai"><div class="ai-tag">✦ WHAT CHANGED SINCE ${fmtDate(b.since).toUpperCase()}</div><p style="color:var(--ink)">${esc(b.summary)}</p><div class="meta" style="margin-top:6px">Generated ${rel(b.generated_at)}</div></div>
    <div class="card"><h3>Your assumptions</h3><ul class="clean">${b.assumption_checks.map((a) => `<li><span class="grow">${esc(a.assumption)}</span><span class="pill ${a.verdict}">${a.verdict.replace('_', ' ')}</span></li>`).join('')}</ul></div>
    <div class="card"><h3>What happened</h3><ul class="clean">${b.items.map((i) => `<li><span class="grow">${esc(i.headline)}<div class="meta">${esc(i.source)} · ${rel(i.date)}</div></span><span class="pill ${i.impact}">${i.impact}</span></li>`).join('')}</ul></div>
    <div class="notice">Summary of public information checked against your own thesis. Not investment advice.</div>`;

  screens.brief = (sym) => {
    const th = thesisBySym(sym);
    if (!th) return '<div class="page"><div class="empty">No thesis.</div></div>';
    const b = db.briefs[th.id];
    let main;
    if (ui.briefLoading) main = `<div class="card"><div class="empty"><div class="big">✦</div>Reading results, filings and news since your thesis…</div></div>`;
    else if (!b) main = `<div class="card"><div class="empty"><div class="big">✦</div>Get a short brief on what changed since you wrote your thesis.<br><br><button class="btn primary" onclick="App.generateBrief('${sym}')">Generate brief</button></div></div>`;
    else main = briefBlock(b) + `<button class="btn secondary" onclick="App.generateBrief('${sym}')">Refresh</button>`;
    return `<div class="page">
      <div class="crumb"><a href="#/home">Hub</a> / <a href="#/stock/${sym}">${sym}</a> / What changed</div>
      <div class="pagehead"><div><h1>${sym}: what changed</h1><div class="sub">Checked against your thesis</div></div></div>
      <div class="cols"><div>${main}</div>
        <div class="sticky"><div class="card"><h3>Your thesis</h3><p style="color:var(--ink)">${esc(th.summary)}</p>
          <div class="section-title">Would change your mind</div><ul class="clean">${th.change_my_mind.map((a) => `<li><span>✕</span><span class="grow">${esc(a)}</span></li>`).join('')}</ul></div>
          <div class="card"><h3>Last 3 months</h3>${chart(sym, { range: '3M', w: 360, h: 150 })}</div></div></div>
    </div>`;
  };

  // ----- triggers (all stocks) -----
  screens.triggers = () => {
    const f = ui.triggerFilter;
    const list = db.triggers.filter((t) => t.status === f);
    const count = (s) => db.triggers.filter((t) => t.status === s).length;
    const row = (t) => {
      const note = t.origin_note_id && db.notes.find((n) => n.id === t.origin_note_id);
      const when = t.params.review_on ? rel(t.params.review_on) : t.params.expected_on ? rel(t.params.expected_on) : t.params.level ? money(t.params.level, ccyOf(t.symbol)) : '';
      return `<tr><td><a href="#/stock/${t.symbol}"><b>${t.symbol}</b></a></td>
        <td>${typeIcon(t.type, t.symbol)} ${esc(t.label)}${t.ai_reason ? `<div class="meta" style="margin-top:3px">✦ ${esc(t.ai_reason)}</div>` : ''}${note ? `<div class="meta" style="margin-top:3px">From note: “${esc(note.body.slice(0, 60))}…”</div>` : ''}</td>
        <td>${TYPE_LABEL[t.type]}</td><td class="num">${when}</td><td>${RUNS_ON[t.runs_on]}${t.kite_alert_name && t.status === 'active' ? `<div class="meta" style="margin-top:4px"><code>${t.kite_alert_name}</code></div>` : ''}</td>
        <td class="r">${t.status === 'proposed' ? `<div class="row" style="justify-content:flex-end"><button class="btn small primary" onclick="App.confirmTrigger('${t.id}')">Confirm</button><button class="btn small secondary" onclick="App.dismissTrigger('${t.id}')">Dismiss</button></div>`
          : t.status === 'active' ? `<button class="btn small secondary" onclick="App.dismissTrigger('${t.id}')">Turn off</button>`
          : t.status === 'fired' ? `<span class="meta">Fired ${rel(t.fired_at || NOW.toISOString())}</span>` : ''}</td></tr>`;
    };
    return `<div class="page">
      <div class="pagehead"><div><h1>Triggers</h1><div class="sub">Price triggers on Indian stocks are Kite alerts. Price triggers on US stocks run on Investor Buddy’s price watch. Time and event triggers run in Investor Buddy. All of them only notify you.</div></div></div>
      <div class="toolbar">${seg([['proposed', `Proposed (${count('proposed')})`], ['active', `Active (${count('active')})`], ['fired', `Fired (${count('fired')})`]], f, 'App.filterTriggers')}
        ${f === 'proposed' && list.length ? '<span class="meta">AI proposed these from your notes. Nothing is set until you confirm.</span>' : ''}</div>
      ${list.length ? `<table class="tbl"><thead><tr><th>Stock</th><th>Trigger</th><th>Type</th><th>When / level</th><th>Runs on</th><th></th></tr></thead><tbody>${list.map(row).join('')}</tbody></table>`
        : `<div class="card"><div class="empty"><div class="big">⚑</div>No ${f} triggers.</div></div>`}
    </div>`;
  };

  // ----- inbox -----
  screens.inbox = () => {
    const open = unreviewed();
    const sync = pendingSync();
    const stale = db.connections.filter(isStale);
    const done = db.trigger_events.filter((e) => e.status === 'reviewed');
    const row = (e) => {
      const t = db.triggers.find((x) => x.id === e.trigger_id);
      return `<div class="card tap" onclick="App.go('#/review/${e.id}')"><div class="row" style="align-items:center;gap:20px">
        <div class="trigger grow"><div class="tic">${typeIcon(t.type, e.symbol)}</div><div class="grow">
          <div class="row"><b style="font-size:15px">${e.symbol}</b><span class="meta">fired ${rel(e.fired_at)}</span></div>
          <p style="margin-top:2px">${esc(e.fired_detail)}</p>
          <div class="row" style="margin-top:6px">${RUNS_ON[t.runs_on]}${e.status === 'reviewed' ? ` <span class="pill neutral">${DECISION_LABEL[e.decision]}</span>` : ''}</div></div></div>
        <div style="width:300px">${chart(e.symbol, { range: '1M', w: 300, h: 100, highlight: t.id })}</div>
        ${e.status === 'unreviewed' ? '<button class="btn primary">Review</button>' : ''}</div></div>`;
    };
    return `<div class="page">
      <div class="pagehead"><div><h1>Inbox</h1><div class="sub">New trades to explain and fired triggers waiting for your decision</div></div></div>
      ${sync.length || stale.length ? `<div class="banners" style="margin-bottom:14px">
        ${sync.map((s) => `<div class="banner brand" onclick="App.go('#/capture/${s.id}')"><div class="ic">✎</div><div class="grow"><b>${s.type === 'BUY' ? ((thesisBySym(s.symbol) || {}).status && thesisBySym(s.symbol).status !== 'closed' ? 'Added' : 'New buy') : 'Sold'} on ${BROKERS[s.broker].name}: ${s.symbol}</b><span>${s.quantity} shares${s.price ? ` at ${money(s.price, s.currency)}` : ''}. Why did you ${s.type === 'BUY' ? 'buy' : 'sell'}?</span></div><div>›</div></div>`).join('')}
        ${stale.map((c) => `<div class="banner amber" onclick="App.go('#/upload/${c.broker}')"><div class="ic">⤒</div><div class="grow"><b>${BROKERS[c.broker].name} holdings are ${daysSince(c.last_synced_at)} days old</b><span>Upload your latest holdings so Investor Buddy can spot new buys and sells.</span></div><div>›</div></div>`).join('')}
      </div>` : ''}
      ${open.length ? open.map(row).join('') : '<div class="card"><div class="empty"><div class="big">✓</div>All caught up.</div></div>'}
      ${done.length ? `<div class="section-title">Reviewed</div>${done.map(row).join('')}` : ''}
    </div>`;
  };

  // ----- review -----
  screens.review = (eid) => {
    const e = db.trigger_events.find((x) => x.id === eid);
    if (!e) return '<div class="page"><div class="empty">Not found.</div></div>';
    const th = thesisById(e.thesis_id);
    const t = db.triggers.find((x) => x.id === e.trigger_id);
    const lastDecision = db.decisions.filter((d) => d.thesis_id === th.id && d.trigger_event_id !== eid).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    const since = lastDecision ? lastDecision.created_at : th.created_at;
    const notesSince = notesOf(th.id).filter((n) => n.created_at > since);
    const r = ui.review[eid] || (ui.review[eid] = { decision: null, comment: '', snooze: 30 });
    const b = db.briefs[th.id];
    const reviewed = e.status === 'reviewed';
    const q = quote(e.symbol);
    const ccy = ccyOf(e.symbol);
    const p = position(e.symbol);
    const brokers = p ? p.lots.map((l) => BROKERS[l.broker].app).join(' or ') : 'your broker';

    const decisionPanel = reviewed ? `<div class="card"><h3>Decision recorded</h3><p>${DECISION_LABEL[e.decision]}</p></div>` : `
      <div class="card"><h3>Your decision</h3>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px">
          ${['hold', 'revise', 'plan_to_sell', 'snooze'].map((k) => `<button class="btn ${r.decision === k ? 'primary' : 'secondary'}" onclick="App.pickDecision('${eid}','${k}')">${DECISION_LABEL[k]}</button>`).join('')}</div>
        ${r.decision === 'snooze' ? `<label class="lbl">Ask me again in</label>${seg([[7, '1 week'], [30, '1 month'], [90, '3 months']], r.snooze, `App.pickSnooze.bind(null,'${eid}')`, true)}` : ''}
        ${r.decision === 'plan_to_sell' ? `<div class="card" style="margin:12px 0 0;background:var(--surface-2)"><p style="margin:0">Investor Buddy never sells for you. When you’re ready, sell in ${brokers}. The next sync${p && p.lots.some((l) => conn(l.broker).method === 'manual_upload') ? ' or Vested upload' : ''} will find the sale and ask you why.</p>
          <div class="row wrap" style="margin-top:10px">${brokerButtons(e.symbol)}</div></div>` : ''}
        ${r.decision === 'revise' ? '<div class="meta" style="margin-top:10px">You’ll edit the thesis after recording this.</div>' : ''}
        <label class="lbl">Why? (optional)</label>
        <textarea style="min-height:70px" placeholder="e.g. Growth still above my line, holding." oninput="App.reviewComment('${eid}',this.value)">${esc(r.comment)}</textarea>
        <button class="btn primary block" style="margin-top:12px" ${r.decision ? '' : 'disabled'} onclick="App.recordDecision('${eid}')">Record decision</button></div>`;

    return `<div class="page">
      <div class="crumb"><a href="#/inbox">Inbox</a> / Review ${e.symbol}</div>
      <div class="pagehead"><div><div class="row"><h1>Review ${e.symbol}</h1>${p ? p.lots.map((l) => brokerPill(l.broker)).join('') : ''}</div><div class="sub">Trigger fired ${rel(e.fired_at)}</div></div>
        <div class="actions"><button class="btn secondary" onclick="App.openStock('${e.symbol}')">Open stock record</button></div></div>
      <div class="cols"><div>
        <div class="banner amber" style="cursor:default;margin-bottom:12px"><div class="ic">${typeIcon(t.type, e.symbol)}</div><div class="grow"><b>${esc(t.label)}</b><span>${esc(e.fired_detail)}</span></div></div>
        <div class="card"><div class="row">${q ? `<b class="num" style="font-size:18px">${money(q.ltp, ccy)}</b><span class="${cls(q.pnl)} num">${pct(q.pnlPct)} vs your average</span>` : ''}<span class="grow"></span><span class="meta">last 6 months</span></div>
          ${chart(e.symbol, { range: '6M', w: 720, h: 220, detailed: true, highlight: t.id })}${chartLegend(true)}</div>
        <div class="section-title">Why you bought</div>
        <div class="card"><h3 style="line-height:1.35;font-size:16px">${esc(th.summary)}</h3><p style="font-style:italic">“${esc(th.raw_reason)}”</p><div class="meta" style="margin-top:6px">Written ${fmtDate(th.created_at)} · ${th.horizon}</div></div>
        <div class="card"><h3>You said this would change your mind</h3><ul class="clean">${th.change_my_mind.map((a) => `<li><span>✕</span><span class="grow">${esc(a)}</span></li>`).join('')}</ul></div>
        <div class="section-title">Your notes since ${lastDecision ? 'your last decision' : 'then'} (${notesSince.length})</div>
        ${notesSince.length ? notesSince.map((n) => `<div class="card"><div class="row between"><span class="meta">${KIND_ICON[n.kind]} ${fmtDate(n.created_at)}</span>${noteTags(n)}</div>${tradeTags(n) ? `<div class="trade-tags">${tradeTags(n)}</div>` : ''}<p style="color:var(--ink)">${esc(n.body)}</p></div>`).join('') : '<div class="meta">No notes.</div>'}
        <div class="section-title">What changed</div>
        ${b ? briefBlock(b) : `<button class="btn secondary" onclick="App.generateBrief('${e.symbol}', true)">Generate brief ✦</button>`}
      </div><div class="sticky">${decisionPanel}</div></div>
    </div>`;
  };

  // ----- brokers -----
  screens.brokers = () => {
    const card = (c) => {
      const B = BROKERS[c.broker];
      const lots = db.holdings.filter((h) => h.broker === c.broker);
      const off = c.status === 'disconnected';
      const status = off ? '<span class="pill none">Not connected</span>' : isStale(c) ? '<span class="pill proposed">Upload due</span>' : '<span class="pill active">Connected</span>';
      const actions = off
        ? (c.method === 'manual_upload' ? `<button class="btn primary" onclick="App.go('#/upload/${c.broker}')">Upload holdings</button>` : `<button class="btn primary" onclick="App.go('#/connect/${c.broker}')">Connect ${B.name}</button>`)
        : `${c.method === 'manual_upload' ? `<button class="btn primary" onclick="App.go('#/upload/${c.broker}')">⤒ Upload new file</button>` : `<button class="btn secondary" onclick="App.syncBroker('${c.broker}')">↻ Sync now</button>`}
           <button class="btn ghost" onclick="App.disconnect('${c.broker}')">Disconnect</button>`;
      return `<div class="card"><div class="row"><div class="tic" style="width:40px;height:40px;font-weight:700">${B.name[0]}</div>
          <div class="grow"><h3>${B.name}</h3><div class="meta">${B.method}${c.account_id && !off ? ` · ${c.account_id}` : ''}</div></div>${status}</div>
        <p>${B.how}</p>
        <ul class="clean" style="margin-top:12px">
          <li><span class="grow">Markets</span><span class="meta">${c.markets.join(', ')}</span></li>
          ${off ? '' : `<li><span class="grow">${c.method === 'manual_upload' ? 'Last upload' : 'Last sync'}</span><span class="meta">${rel(c.last_synced_at)}${c.last_file ? ` · ${esc(c.last_file)}` : ''}</span></li>
          ${c.broker === 'zerodha' ? '<li><span class="grow">Session</span><span class="meta">Ends 6:00 AM tomorrow</span></li>' : ''}
          <li><span class="grow">Holdings</span><span class="meta">${lots.length} stock${lots.length === 1 ? '' : 's'}${lots.length ? ` · ${lots.map((l) => l.symbol).join(', ')}` : ''}</span></li>`}
          <li><span class="grow">Price triggers</span><span class="meta">${c.price_alerts === 'kite' ? 'Created as Kite alerts' : 'Investor Buddy price watch'}</span></li>
        </ul>
        <div class="row" style="margin-top:12px">${actions}</div></div>`;
    };
    return `<div class="page" style="max-width:1100px">
      <div class="pagehead"><div><h1>Brokers</h1><div class="sub">Where your holdings come from. Investor Buddy only reads holdings; it never places orders at any broker.</div></div>
        <div class="actions"><button class="btn secondary" onclick="App.syncNow()">↻ Sync all</button></div></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px">${db.connections.map(card).join('')}</div>
      <div class="card" style="margin-top:8px;background:var(--surface-2)"><h3>Same stock at two brokers?</h3><p>Investor Buddy keeps one thesis per stock and shows each broker’s lot under Position. Example: MSFT is held at both Vested and INDmoney.</p></div>
    </div>`;
  };

  // ----- connect an API broker (Zerodha / INDmoney) -----
  screens.connect = (b) => {
    const B = BROKERS[b]; const c = conn(b);
    if (!B || !c || c.method === 'manual_upload') return '<div class="page"><div class="empty">Unknown broker.</div></div>';
    const connected = c.status !== 'disconnected';
    return `<div class="page narrow">
      <div class="crumb"><a href="#/brokers">Brokers</a> / Connect ${B.name}</div>
      <div class="pagehead"><div><h1>Connect ${B.name}</h1><div class="sub">${B.method}</div></div></div>
      <div class="card">${connected ? `<div class="empty"><div class="big">✓</div>${B.name} is connected.<br><br><a href="#/brokers">Back to Brokers</a></div>` : `
        <h3>What Investor Buddy will be able to do</h3><ul class="clean">
          <li><span>✓</span><span class="grow">Read your holdings (stock, quantity, average price)</span></li>
          ${b === 'zerodha' ? '<li><span>✓</span><span class="grow">Create and read price alerts in Kite for your price triggers</span></li>' : ''}
          <li><span>✕</span><span class="grow">Place, change or cancel orders</span></li>
          <li><span>✕</span><span class="grow">Move money</span></li></ul>
        <p>${B.how}</p>
        <button class="btn primary block" style="margin-top:16px" onclick="App.authorize('${b}')">Continue to ${B.name} to approve</button>`}</div>
    </div>`;
  };

  // ----- Vested: manual CSV upload -----
  const SAMPLE_CSV = 'Symbol,Name,Quantity,Average Cost (USD)\nMSFT,Microsoft Corp,4,405.00\nNVDA,NVIDIA Corp,15,128.90\nAMZN,Amazon.com Inc,5,218.40\n';
  const TEMPLATE_CSV = 'Symbol,Quantity,Average Cost (USD),Buy Date (optional, YYYY-MM-DD)\nAAPL,10,190.50,2026-03-14\n';

  function parseCSV(text) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cell.trim()); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell.trim()); if (row.some((c) => c)) rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    row.push(cell.trim()); if (row.some((c) => c)) rows.push(row);
    return rows;
  }
  function guessCol(headers, re) { const i = headers.findIndex((h) => re.test(h)); return i < 0 ? '' : String(i); }
  function loadUpload(name, text) {
    const rows = parseCSV(text);
    if (rows.length < 2) { ui.upload = { ...ui.upload, step: 1, error: 'That file has no data rows.' }; return render(); }
    const headers = rows[0];
    ui.upload = { ...ui.upload, step: 2, error: null, fileName: name, headers, rows: rows.slice(1),
      map: { symbol: guessCol(headers, /symbol|ticker/i), qty: guessCol(headers, /qty|quantity|shares|units/i), avg: guessCol(headers, /avg|average|cost|price/i) }, treatMissingAsSold: true };
    render();
  }
  // Compare the uploaded rows with the broker's current lots (backend: POST /uploads/:broker/preview)
  function uploadDiff(u) {
    const b = u.broker;
    const num = (s) => parseFloat(String(s).replace(/[$,₹\s]/g, ''));
    const parsed = [], errors = [];
    if (u.map.symbol === '' || u.map.qty === '' || u.map.avg === '') return { parsed, errors: ['Choose a column for symbol, quantity and average cost.'], changes: [] };
    u.rows.forEach((r, i) => {
      const sym = (r[+u.map.symbol] || '').toUpperCase().replace(/[^A-Z0-9.\-]/g, '');
      const qty = num(r[+u.map.qty]), avg = num(r[+u.map.avg]);
      if (!sym) return errors.push(`Row ${i + 2}: missing symbol`);
      if (!(qty >= 0) || !(avg >= 0)) return errors.push(`Row ${i + 2} (${sym}): quantity or cost is not a number`);
      parsed.push({ symbol: sym, quantity: qty, average_price: avg });
    });
    const old = db.holdings.filter((h) => h.broker === b);
    const changes = [];
    parsed.forEach((r) => {
      const o = old.find((h) => h.symbol === r.symbol);
      if (!o) changes.push({ kind: 'new', ...r, delta: r.quantity, price: r.average_price });
      else if (r.quantity > o.quantity) changes.push({ kind: 'added', ...r, delta: r.quantity - o.quantity, price: (r.quantity * r.average_price - o.quantity * o.average_price) / (r.quantity - o.quantity) });
      else if (r.quantity < o.quantity) changes.push({ kind: 'reduced', ...r, delta: o.quantity - r.quantity, price: null });
      else changes.push({ kind: 'same', ...r, delta: 0 });
    });
    old.filter((o) => !parsed.some((r) => r.symbol === o.symbol)).forEach((o) => changes.push({ kind: 'missing', symbol: o.symbol, quantity: 0, average_price: o.average_price, delta: o.quantity, price: null }));
    return { parsed, errors, changes };
  }

  screens.upload = (b) => {
    const B = BROKERS[b]; const c = conn(b);
    if (!B || !c || c.method !== 'manual_upload') return '<div class="page"><div class="empty">This broker syncs through its API.</div></div>';
    if (!ui.upload || ui.upload.broker !== b) ui.upload = { broker: b, step: 1 };
    const u = ui.upload;
    const head = `<div class="crumb"><a href="#/brokers">Brokers</a> / Upload ${B.name} holdings</div>
      <div class="pagehead"><div><h1>Upload ${B.name} holdings</h1><div class="sub">${B.name} has no API. Upload a holdings file and Investor Buddy will find what changed since your last upload${c.status !== 'disconnected' ? ` (${rel(c.last_synced_at)}, ${esc(c.last_file)})` : ''}.</div></div></div>
      <div class="steps">${[1, 2].map((n) => `<div class="${u.step >= n ? 'on' : ''}"></div>`).join('')}</div>`;
    if (u.step === 1) {
      return `<div class="page" style="max-width:900px">${head}
        <div style="display:grid;grid-template-columns:1.3fr 1fr;gap:16px">
          <div class="card"><h3>1. Get your holdings file</h3>
            <p>Export your holdings from ${B.name} as a CSV, or copy them into our template. You need three columns: <b>symbol</b>, <b>quantity</b> and <b>average cost in USD</b>. Other columns are ignored.</p>
            <button class="btn secondary" style="margin-top:12px" onclick="App.downloadTemplate()">⤓ Download template (CSV)</button>
            <h3 style="margin-top:22px">2. Upload it</h3>
            <label class="card" style="display:block;text-align:center;border-style:dashed;margin-top:10px;cursor:pointer;padding:28px">
              <input type="file" accept=".csv,text/csv" style="display:none" onchange="App.pickFile(this)">
              <div style="font-size:26px">⤒</div><b>Choose a CSV file</b><div class="meta">Only read in your browser for this mock</div></label>
            ${u.error ? `<div class="pill weakening" style="margin-top:6px">${esc(u.error)}</div>` : ''}
            <button class="btn ghost small" onclick="App.useSampleFile()">Or use a sample Vested file</button></div>
          <div class="card" style="background:var(--surface-2)"><h3>What happens next</h3><ul class="clean">
            <li><span>1</span><span class="grow">You check the column mapping and a preview.</span></li>
            <li><span>2</span><span class="grow">Investor Buddy compares the file with your last upload: new stocks, added shares, sold shares.</span></li>
            <li><span>3</span><span class="grow">Each new buy or sell asks you why, the same as a Zerodha or INDmoney sync.</span></li>
            <li><span>⏰</span><span class="grow">We’ll remind you to upload again after ${c.stale_after_days} days.</span></li></ul></div>
        </div></div>`;
    }
    const d = uploadDiff(u);
    const colSel = (k, label) => `<div><label class="lbl">${label}</label><select onchange="App.mapCol('${k}',this.value)"><option value="">—</option>${u.headers.map((h, i) => `<option value="${i}" ${String(u.map[k]) === String(i) ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select></div>`;
    const KIND = { new: ['New stock', 'proposed'], added: ['Added shares', 'active'], reduced: ['Sold some', 'weakening'], missing: ['Not in file', 'weakening'], same: ['No change', 'neutral'] };
    const changed = d.changes.filter((x) => x.kind !== 'same' && (x.kind !== 'missing' || u.treatMissingAsSold));
    return `<div class="page" style="max-width:1000px">${head}
      <div class="card"><div class="row between"><h3>${esc(u.fileName)}</h3><button class="btn ghost small" onclick="App.uploadStep(1)">Choose another file</button></div>
        <p>${u.rows.length} rows. Check that these columns are right.</p>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px">${colSel('symbol', 'Symbol')}${colSel('qty', 'Quantity')}${colSel('avg', 'Average cost (USD)')}</div>
        ${d.errors.length ? `<div style="margin-top:12px">${d.errors.map((e) => `<div class="pill weakening" style="margin:2px 4px 2px 0">${esc(e)}</div>`).join('')}</div>` : ''}</div>
      <div class="section-title">What changed since your last upload</div>
      <table class="tbl"><thead><tr><th>Stock</th><th>Change</th><th class="r">Before</th><th class="r">Now</th><th class="r">Avg cost</th><th>Notes</th></tr></thead><tbody>
        ${d.changes.map((x) => { const o = db.holdings.find((h) => h.broker === b && h.symbol === x.symbol);
          return `<tr><td><b>${x.symbol}</b></td><td><span class="pill ${KIND[x.kind][1]}">${KIND[x.kind][0]}</span></td><td class="r">${o ? o.quantity : '—'}</td><td class="r">${x.quantity}</td><td class="r">${money(x.average_price, 'USD')}</td>
          <td class="meta">${x.kind === 'added' || x.kind === 'new' ? `Bought ${x.delta} at ≈ ${money(x.price, 'USD')}` : x.kind === 'reduced' ? `Sold ${x.delta}` : x.kind === 'missing' ? `<label class="row"><input type="checkbox" ${u.treatMissingAsSold ? 'checked' : ''} onchange="App.toggleMissing()"> Treat as sold (${x.delta} sh)</label>` : ''}
          ${!db.prices[x.symbol] && x.kind !== 'missing' ? ' · no price data in mock feed' : ''}</td></tr>`; }).join('')}
      </tbody></table>
      <div class="row" style="justify-content:flex-end;margin-top:16px"><span class="meta">${changed.length} change${changed.length === 1 ? '' : 's'} · each will ask you why</span>
        <button class="btn secondary" onclick="App.uploadStep(1)">Back</button><button class="btn primary" ${d.errors.length && !d.parsed.length ? 'disabled' : ''} onclick="App.confirmUpload()">Import holdings</button></div>
    </div>`;
  };

  // ----- notes (all stocks) -----
  // GET /notes  -> every note, grouped per stock; newest first inside each stock
  const noteCard = (n, { showSymbol = false } = {}) => {
    const ccy = ccyOf(n.symbol);
    if (ui.noteEdit && ui.noteEdit.id === n.id) return noteEditor(n, ccy);
    return `<div class="tl-item ${n.intent ? `intent-${n.intent}` : n.stance}"><div class="card note-card">
      <div class="row between"><span class="meta">${showSymbol ? `<a href="#/stock/${n.symbol}"><b>${n.symbol}</b></a> · ` : ''}${KIND_ICON[n.kind]} ${n.kind} · ${fmtDate(n.created_at)}${n.anchor ? ` · 📍 pinned to ${fmtDate(n.anchor.date)} at ${money(n.anchor.price, ccy)}` : ''}</span>
        <span class="note-right">${noteTags(n)}<button class="btn ghost small note-edit" onclick="App.editNoteStart('${esc(n.id)}')" aria-label="Edit note">✎ Edit</button></span></div>
      ${(() => { const t = tradeTags(n); return t ? `<div class="trade-tags">${t}</div>` : ''; })()}
      <p style="color:var(--ink)">${esc(n.body)}</p>${n.url ? `<div class="meta" style="margin-top:6px"><a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.url)}</a></div>` : ''}
      ${n.kind === 'screenshot' ? '<div style="margin-top:8px;height:90px;max-width:260px;border-radius:8px;background:repeating-linear-gradient(45deg,#eceef1,#eceef1 8px,#f6f7f9 8px,#f6f7f9 16px);display:grid;place-items:center" class="meta">screenshot</div>' : ''}
    </div></div>`;
  };

  // Inline editor for a note in a notes list (stock page Notes tab, Notes page). Same save path as the chart bubble.
  function noteEditor(n, ccy) {
    const e = ui.noteEdit;
    const th = thesisBySym(n.symbol);
    return `<div class="tl-item ${e.intent ? `intent-${e.intent}` : e.stance}"><div class="card note-card editing">
      <div class="meta">Editing · ${KIND_ICON[n.kind]} ${n.kind} · ${fmtDate(n.created_at)}${n.anchor ? ` · 📍 pinned to ${fmtDate(n.anchor.date)} at ${money(n.anchor.price, ccy)}` : ''}</div>
      <div class="intent-lbl">This note is about</div>
      <div class="seg intent-seg" role="radiogroup" aria-label="Note type">${INTENTS.map(([k, l]) => `<button class="${k} ${k === e.intent ? 'on' : ''}" role="radio" aria-checked="${k === e.intent}" onclick="App.editNoteSet('intent','${k}')">${l}</button>`).join('')}</div>
      <textarea id="note-edit-text" oninput="App.editNoteSet('body', this.value, true)" onkeydown="if((event.metaKey||event.ctrlKey)&&event.key==='Enter')App.editNoteSave(); if(event.key==='Escape'){event.stopPropagation();App.editNoteCancel()}">${esc(e.body)}</textarea>
      ${th ? `<div class="stance-seg">${seg([['strengthens', '＋ Stronger'], ['neutral', 'Neutral'], ['weakens', '－ Weaker']], e.stance, "App.editNoteStance", false)}</div>` : ''}
      <div class="row" style="margin-top:10px"><button class="btn ghost small danger" onclick="App.editNoteDelete()">Delete</button><span class="meta grow">⌘↵ to save · Esc to cancel</span>
        <button class="btn small secondary" onclick="App.editNoteCancel()">Cancel</button><button class="btn small primary" onclick="App.editNoteSave()">Save changes</button></div>
    </div></div>`;
  }

  screens.notes = (selected) => {
    const q = (ui.noteSearch || '').trim().toLowerCase();
    const match = (n) => !q || n.body.toLowerCase().includes(q) || n.symbol.toLowerCase().includes(q);
    // stocks with notes, most recently noted first
    const bySym = {};
    db.notes.forEach((n) => { (bySym[n.symbol] = bySym[n.symbol] || []).push(n); });
    Object.values(bySym).forEach((ns) => ns.sort((a, b) => b.created_at.localeCompare(a.created_at)));
    const stocks = Object.keys(bySym).sort((a, b) => bySym[b][0].created_at.localeCompare(bySym[a][0].created_at));
    const sel = selected && bySym[selected] ? selected : '';
    const total = db.notes.length;

    const side = `<div class="card notes-side">
      <a class="ns-row ${!sel ? 'on' : ''}" href="#/notes"><span class="grow"><b>All stocks</b></span><span class="ns-count">${total}</span></a>
      ${stocks.map((sym) => { const th = thesisBySym(sym); return `<a class="ns-row ${sel === sym ? 'on' : ''}" href="#/notes/${sym}">
        <span class="grow"><b>${sym}</b>${th && th.status !== 'closed' ? '' : ' <span class="meta">· no thesis</span>'}<div class="meta">Latest ${rel(bySym[sym][0].created_at)}</div></span>
        <span class="ns-count">${bySym[sym].length}</span></a>`; }).join('')}
    </div>`;

    const group = (sym) => {
      const ns = bySym[sym].filter(match);
      if (!ns.length) return '';
      const th = thesisBySym(sym);
      return `<div class="notes-group">
        <div class="row between ng-head"><div><a href="#/stock/${sym}" class="ng-sym">${sym}</a> <span class="meta">${esc(inst(sym).name)}${th && th.status !== 'closed' ? ` · ${esc(th.summary)}` : ''}</span></div>
          ${!sel ? `<a class="meta" href="#/notes/${sym}">${ns.length} note${ns.length === 1 ? '' : 's'} ›</a>` : ''}</div>
        <div class="timeline">${ns.map((n) => noteCard(n)).join('')}</div></div>`;
    };
    const body = sel ? group(sel) : stocks.map(group).join('');

    return `<div class="page">
      <div class="pagehead"><div><h1>Notes</h1><div class="sub">Every note you’ve written, per stock, newest first.</div></div>
        <div class="actions"><input type="text" style="width:260px" placeholder="Search notes…" value="${esc(ui.noteSearch || '')}" oninput="App.searchNotes(this.value)"></div></div>
      <div class="notes-layout">
        <div>${side}</div>
        <div>
          ${sel ? `<div class="quick-note" style="margin:0 0 16px"><span class="qn-ic">💭</span>
            <input type="text" id="qn" placeholder="Add a note on ${sel}…" onkeydown="if(event.key==='Enter')App.quickNote('${sel}')">
            <button class="btn primary small" onclick="App.quickNote('${sel}')">Add note</button>
            <button class="btn ghost small" onclick="App.openNote('${sel}')">More…</button>
            <a class="btn ghost small" href="#/stock/${sel}">Open ${sel} ›</a></div>` : ''}
          ${body || `<div class="card"><div class="empty"><div class="big">💭</div>${q ? `No notes match “${esc(q)}”.` : 'No notes yet. Click any point on a chart in the Hub to add one.'}</div></div>`}
        </div>
      </div>
    </div>`;
  };

  // ----- account -----
  screens.account = () => {
    const u = db.user;
    const md = db.integrations.market_data;
    return `<div class="page" style="max-width:1000px">
      <div class="pagehead"><div><h1>Account</h1><div class="sub">${esc(u.name)} · ${esc(u.email)}</div></div><div class="actions"><button class="btn secondary" onclick="App.logout()">Sign out</button></div></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
        <div class="card"><h3>Profile</h3><ul class="clean">
          <li><span class="grow">Sign-in</span><span class="meta">Google · ${esc(u.email)}</span></li>
          <li><span class="grow">Totals shown in</span><span class="meta">INR (₹)</span></li>
          <li><span class="grow">Brokers</span><span class="meta"><a href="#/brokers">${db.connections.filter((c) => c.status !== 'disconnected').length} connected ›</a></span></li>
        </ul></div>
        <div class="card"><h3>Data sources</h3><ul class="clean">
          <li><span class="grow">Prices &amp; charts<div class="meta">${esc(md.provider)} · ${md.covers.join(', ')} · ${md.delay} · ${md.note}</div></span><span class="pill active">${md.status}</span></li>
          <li><span class="grow">USD/INR<div class="meta">${inr(db.fx.USDINR)} per $ · updated ${rel(db.fx.as_of)}</div></span><span class="pill active">ok</span></li>
          <li><span class="grow">Events &amp; news<div class="meta">${db.integrations.data_feed.covers.join(' · ')}</div></span><span class="pill active">${db.integrations.data_feed.status}</span></li>
        </ul></div>
        <div class="card"><h3>Notifications</h3><ul class="clean">
          <li><span class="grow">Triggers run by Investor Buddy (email + browser)</span><input type="checkbox" checked></li>
          <li><span class="grow">New trade found on sync or upload</span><input type="checkbox" checked></li>
          <li><span class="grow">Reminder when a Vested upload is due</span><input type="checkbox" checked></li>
          <li><span class="grow">Weekly “unreviewed” digest</span><input type="checkbox"></li>
          <li><span class="grow meta">Price alerts on Indian stocks are sent by Kite.</span></li>
        </ul></div>
        <div class="card"><h3>What Investor Buddy never does</h3><ul class="clean">
          <li><span>✕</span><span class="grow">Place, change or cancel orders at any broker</span></li>
          <li><span>✕</span><span class="grow">Recommend stocks or tell you to buy or sell</span></li>
          <li><span>✕</span><span class="grow">Show Kite’s market data (charts use a separately licensed feed)</span></li>
        </ul></div>
      </div>
      <div class="notice">Web UI mock · data is illustrative</div>
    </div>`;
  };

  // ---------- modals ----------
  function renderModal() {
    const m = ui.modal;
    if (!m) { $('#overlay').innerHTML = ''; return; }
    let html = '';
    if (m.kind === 'note') {
      const th = thesisBySym(m.sym);
      html = `<h2>Note on ${m.sym}</h2><div class="meta">${th && th.status !== 'closed' ? `Thesis: ${esc(th.summary)}` : 'No thesis yet. The note is kept on this stock.'}</div>
        <label class="lbl">Type</label>${seg(Object.keys(KIND_ICON).map((k) => [k, `${KIND_ICON[k]} ${k}`]), m.kind2, 'App.noteKind', true)}
        ${m.kind2 === 'link' ? `<label class="lbl">Link</label><input type="text" placeholder="https://" value="${esc(m.url)}" oninput="App.modalField('url',this.value)">` : ''}
        ${m.kind2 === 'screenshot' ? '<label class="lbl">Screenshot</label><div class="card" style="text-align:center;color:var(--ink-3);border-style:dashed">🖼 Drop an image or paste from clipboard (mock)</div>' : ''}
        ${m.kind2 === 'voice' ? `<label class="lbl">Voice note</label><div class="row"><button class="mic" onclick="App.modalField('body','Check again after next results. If growth is under 10% I will rethink.');App.renderModal()">🎙</button><span class="meta">Click to record. The transcript appears below.</span></div>` : ''}
        <label class="lbl">${m.kind2 === 'text' ? 'Your note' : 'What’s noteworthy?'}</label>
        <textarea placeholder="e.g. Would add more if it falls 15%. Check again after results." oninput="App.modalField('body',this.value)">${esc(m.body)}</textarea>
        <label class="lbl">How does this affect your thesis?</label>${seg(['strengthens', 'neutral', 'weakens'].map((s) => [s, s]), m.stance, 'App.noteStance', true)}
        <div class="meta" style="margin:12px 2px">✦ AI will suggest a trigger if your note mentions a price, a % move, results or a review date.</div>
        <div class="row" style="justify-content:flex-end"><button class="btn secondary" onclick="App.closeModal()">Cancel</button><button class="btn primary" onclick="App.saveNote()">Save note</button></div>`;
    } else if (m.kind === 'trigger') {
      const p = position(m.sym);
      const ccy = ccyOf(m.sym);
      const sym$ = ccy === 'USD' ? '$' : '₹';
      const avg = p ? p.average_price : 0;
      let fields = '';
      if (m.type === 'pct_move') {
        fields = `<label class="lbl">Notify me when it moves</label>${seg([['down', '▼ Down'], ['up', '▲ Up']], m.direction, 'App.ntDirection', true)}
          <label class="lbl">By % from my average (${money(avg, ccy)})</label><input type="number" value="${m.percent}" oninput="App.modalField('percent',this.value)">
          <div class="meta" style="margin-top:6px">Alert level ≈ ${money(avg * (1 + (m.direction === 'down' ? -1 : 1) * (m.percent || 0) / 100), ccy)}</div>`;
      } else if (m.type === 'price' || m.type === 'target') {
        fields = `${m.type === 'price' ? `<label class="lbl">Direction</label>${seg([['down', 'Falls below'], ['up', 'Rises above']], m.direction, 'App.ntDirection', true)}` : ''}
          <label class="lbl">${m.type === 'target' ? `My target price (${sym$})` : `Price (${sym$})`}</label><input type="number" placeholder="e.g. ${ccy === 'USD' ? '550' : '4500'}" value="${m.level}" oninput="App.modalField('level',this.value)">`;
      } else if (m.type === 'time') {
        fields = `<label class="lbl">Remind me to review in</label>${seg([[30, '1 month'], [90, '3 months'], [180, '6 months'], [365, '1 year']], m.days, 'App.ntDays', true)}
          <div class="meta" style="margin-top:6px">On ${fmtDate(inDays(m.days))}</div>`;
      } else {
        fields = `<label class="lbl">When this happens</label><select onchange="App.modalField('event',this.value)">${[['results', ccy === 'USD' ? 'Quarterly earnings released' : 'Quarterly results announced'], ['business_update', 'Business update released'], ['dividend', 'Dividend / corporate action'], ['agm', ccy === 'USD' ? 'Investor day / shareholder meeting' : 'AGM or analyst meet']].map(([k, l]) => `<option value="${k}" ${m.event === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <div class="meta" style="margin-top:6px">Dates come from the licensed event feed.</div>`;
      }
      const ro = runsOnFor(m.type, m.sym);
      html = `<h2>New trigger · ${m.sym}</h2>
        <label class="lbl">Type</label>${seg(Object.keys(TYPE_ICON).map((k) => [k, `${k === 'price' ? sym$ : TYPE_ICON[k]} ${TYPE_LABEL[k]}`]), m.type, 'App.ntType', true)}
        <div class="meta" style="margin:8px 2px">Runs on ${RUNS_ON[ro]}</div>${fields}
        <div class="card" style="margin-top:16px;background:var(--surface-2)"><p style="margin:0">${ro === 'kite_alert' ? 'Investor Buddy creates this as an alert in your Kite account. Kite watches the price and notifies you, even when Investor Buddy is closed.'
          : ro === 'price_watch' ? 'Kite alerts only cover Indian exchanges, so Investor Buddy watches this price itself using the licensed feed and notifies you.' : 'Investor Buddy runs this itself and notifies you.'} It only notifies you; it never places an order.</p></div>
        <div class="row" style="justify-content:flex-end"><button class="btn secondary" onclick="App.closeModal()">Cancel</button><button class="btn primary" onclick="App.saveNewTrigger()">Create trigger</button></div>`;
    } else if (m.kind === 'revise') {
      const th = thesisBySym(m.sym);
      html = `<h2>Revise ${m.sym} thesis</h2><div class="meta">The old version stays in History.</div>
        <label class="lbl">Thesis in one line</label><textarea id="rv-sum" style="min-height:56px">${esc(th.summary)}</textarea>
        <label class="lbl">What has to stay true</label><textarea id="rv-as">${esc(th.assumptions.join('\n'))}</textarea>
        <label class="lbl">What would change my mind</label><textarea id="rv-cm">${esc(th.change_my_mind.join('\n'))}</textarea>
        <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn secondary" onclick="App.closeModal()">Cancel</button><button class="btn primary" onclick="App.saveRevision('${m.sym}')">Save revision</button></div>`;
    } else if (m.kind === 'addstock') {
      html = `<h2>Add a stock to your Hub</h2><div class="meta">Only the stocks you add appear on the Hub, including ones you hold. Add a holding to follow it, or any other stock to watch it before you buy.</div>
        <input type="text" id="as-q" style="margin-top:14px" placeholder="Search by symbol or name, e.g. INFY, Apple" value="${esc(m.q)}" oninput="App.searchStocks(this.value)">
        <div id="as-results" class="as-results">${addStockResults(m.q)}</div>
        <div class="row" style="justify-content:space-between;margin-top:12px"><span class="meta">${API ? 'New US stock? <a href="/market.html">Find it on Market data →</a> (pulls its prices from Tiingo)' : 'Mock list · real search covers NSE, BSE, NASDAQ, NYSE'}</span><button class="btn secondary" onclick="App.closeModal()">Done</button></div>`;
    } else if (m.kind === 'proposal') {
      const t = db.triggers.find((x) => x.id === m.tid);
      html = `<div class="ai-tag">✦ AI SUGGESTS A TRIGGER FROM YOUR NOTE</div><div style="margin-top:12px">${triggerCard(t, { actions: false })}</div>
        <div class="row" style="justify-content:flex-end"><button class="btn secondary" onclick="App.closeModal();App.toastMsg('Saved as a proposal in Triggers')">Not now</button>
        <button class="btn primary" onclick="App.closeModal();App.confirmTrigger('${t.id}')">Turn it on</button></div>`;
    }
    $('#overlay').innerHTML = `<div class="modal-bg" onclick="if(event.target===this)App.closeModal()"><div class="modal">${html}</div></div>`;
  }

  // ---------- router ----------
  const TABS = ['home', 'notes', 'triggers', 'inbox', 'brokers', 'account'];
  function render() {
    const [, route = 'login', arg] = (location.hash || (API ? '#/home' : '#/login')).split('/'); // no sign-in yet in API mode
    const fn = screens[route] || screens.home;
    for (const k in chartReg) delete chartReg[k];
    ui.bubble = null; $('#bubble').innerHTML = '';
    const content = API && hub.loading && route !== 'home' && route !== 'login' ? '<div class="page"><div class="card"><div class="empty">Loading from the database…</div></div></div>' : fn(decodeURIComponent(arg || ''));
    const active = TABS.includes(route) ? route : route === 'review' ? 'inbox' : ['upload', 'connect'].includes(route) ? 'brokers' : 'home';
    const y = window.scrollY;
    $('#root').innerHTML = route === 'login' ? content : `<div class="shell">${sidebar(active)}<main class="main">${content}</main></div>`;
    if ($('#root').dataset.route === location.hash) window.scrollTo(0, y); else window.scrollTo(0, 0);
    $('#root').dataset.route = location.hash;
    renderModal();
  }
  window.addEventListener('hashchange', () => { ui.noteEdit = null; ui.modal = ui.nextModal || null; ui.nextModal = null; render(); });
  document.addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; if (ui.bubble) closeBubble(); else if (ui.modal) { ui.modal = null; renderModal(); } });
  // open a modal now, or after navigating if the route changes
  const showModal = (m, hash) => { if (hash && location.hash !== hash) { ui.nextModal = m; go(hash); } else { ui.modal = m; render(); } };

  // ---------- actions (each stands in for an API call) ----------
  const actions = {
    go, render, renderModal, toastMsg: toast,
    reset() { if (API) return actions.reload(); db = prep(structuredClone(window.MOCK)); Object.assign(ui, { capture: null, modal: null, review: {}, stockTab: 'thesis', upload: null, market: 'all', broker: 'all', filter: 'all' }); render(); toast('Mock data reset'); },

    // POST /auth/google | /auth/email
    login() { toast('Signed in (mocked)'); setTimeout(() => go('#/home'), 400); },
    logout() { go('#/login'); },
    // POST /sync -> syncs every API broker, emits sync_events for new buys/sells
    syncNow() {
      db.connections.filter((c) => c.method !== 'manual_upload' && c.status !== 'disconnected').forEach((c) => { c.last_synced_at = NOW.toISOString(); });
      const v = db.connections.find((c) => c.method === 'manual_upload' && isStale(c));
      toast(`Synced Zerodha and INDmoney. No new trades.${v ? ` ${BROKERS[v.broker].name} needs a file upload.` : ''}`);
      render();
    },
    // POST /connections/:broker/sync
    syncBroker(b) { conn(b).last_synced_at = NOW.toISOString(); toast(`Synced ${BROKERS[b].name}. No new trades.`); render(); },
    // DELETE /connections/:broker (theses and notes are kept)
    disconnect(b) {
      if (!confirm(`Disconnect ${BROKERS[b].name}? Its holdings will be hidden. Your theses and notes are kept.`)) return;
      conn(b).status = 'disconnected'; render(); toast(`${BROKERS[b].name} disconnected`);
    },
    // OAuth / API consent -> POST /connections/:broker/callback
    authorize(b) {
      toast(`Redirecting to ${BROKERS[b].name}… (mocked)`);
      setTimeout(() => { const c = conn(b); c.status = 'connected'; c.last_synced_at = NOW.toISOString(); go('#/brokers'); toast(`${BROKERS[b].name} connected and synced`); }, 700);
    },
    openBroker(sym, b) { toast(`Opens ${sym} in ${BROKERS[b].app} (mocked)`); },

    setFilter(v) { ui.filter = v; render(); },
    setMarket(v) { ui.market = v; render(); },
    setBroker(v) { ui.broker = v; render(); },
    setView(v) { ui.view = v; render(); },
    // One chart's range: 1M … 5Y, or CUSTOM (opens from/to inputs, prefilled with the range shown now)
    setChartRange(key, v) {
      const cur = rangeOf(key);
      const custom = v === 'CUSTOM' && !cur.custom ? currentWindow(symOfKey(key), cur.range) : cur.custom;
      ui.ranges[key] = { range: v, custom };
      render();
    },
    applyRange(key) {
      const d = domKey(key);
      const from = ($(`#rf-${d}`) || {}).value, to = ($(`#rt-${d}`) || {}).value;
      if (!from || !to) return toast('Pick both a start and an end date');
      if (from >= to) return toast('The start date must be before the end date');
      ui.ranges[key] = { range: 'CUSTOM', custom: { from, to } };
      render();
    },
    // API mode: fetch older history from Tiingo (POST /api/market/refresh { ticker?, years }) and reload
    async loadHistory(tickers, years) {
      const list = tickers ? tickers.split(',') : [null];
      toast(`Fetching ${years} year${years > 1 ? 's' : ''} of prices from Tiingo…`);
      const bad = [];
      for (const t of list) {
        try { const r = await api('/api/market/refresh', t ? { ticker: t, years } : { years }); (r.results || []).filter((x) => !x.ok).forEach((x) => bad.push(`${x.symbol}: ${x.error}`)); }
        catch (e) { bad.push(e.message); }
      }
      await loadHub();
      toast(bad.length ? `Some fetches failed. ${esc(bad.join(' · '))}` : 'Price history updated');
    },
    async reload() { hub.loading = true; render(); await loadHub(); },
    openStock(sym) { ui.stockTab = 'thesis'; go(`#/stock/${sym}`); },
    stockTab(k) { ui.stockTab = k; render(); },

    // ----- upload (Vested) -----
    downloadTemplate() {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([TEMPLATE_CSV], { type: 'text/csv' }));
      a.download = 'investor_buddy_holdings_template.csv'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
    pickFile(input) {
      const f = input.files && input.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = () => loadUpload(f.name, String(r.result));
      r.readAsText(f);
    },
    useSampleFile() { loadUpload('vested_holdings_2026-12-11.csv', SAMPLE_CSV); },
    mapCol(k, v) { ui.upload.map[k] = v; render(); },
    toggleMissing() { ui.upload.treatMissingAsSold = !ui.upload.treatMissingAsSold; render(); },
    uploadStep(n) { ui.upload.step = n; render(); },
    // POST /uploads/:broker/commit -> replaces the broker's lots, emits sync_events
    confirmUpload() {
      const u = ui.upload; const b = u.broker; const d = uploadDiff(u);
      const events = [];
      d.changes.forEach((x) => {
        const lot = db.holdings.find((h) => h.broker === b && h.symbol === x.symbol);
        if (x.kind === 'missing') {
          if (!u.treatMissingAsSold) return;
          db.holdings = db.holdings.filter((h) => h !== lot);
          events.push({ type: 'SELL', symbol: x.symbol, quantity: x.delta, price: null });
          return;
        }
        if (lot) { lot.quantity = x.quantity; lot.average_price = x.average_price; if (!lot.quantity) db.holdings = db.holdings.filter((h) => h !== lot); }
        else { const th = thesisBySym(x.symbol); db.holdings.push({ broker: b, currency: 'USD', symbol: x.symbol, exchange: (position(x.symbol) || {}).exchange || 'NASDAQ', quantity: x.quantity, average_price: x.average_price, first_bought_on: NOW.toISOString(), thesis_id: th && th.status !== 'closed' ? th.id : null }); }
        if (x.kind === 'new' || x.kind === 'added') events.push({ type: 'BUY', symbol: x.symbol, quantity: x.delta, price: +x.price.toFixed(2) });
        if (x.kind === 'reduced') events.push({ type: 'SELL', symbol: x.symbol, quantity: x.delta, price: null });
      });
      // POST /uploads commit also records inferred trades (Vested reports no order history; sells priced from the feed)
      events.forEach((e) => db.trades.push({ id: id('tr'), symbol: e.symbol, broker: b, side: e.type, quantity: e.quantity,
        price: e.price != null ? e.price : (db.quotes[e.symbol] || {}).ltp ?? null, price_estimated: e.price == null, executed_at: NOW.toISOString(), source: 'upload' }));
      events.forEach((e) => db.sync_events.push({ id: id('se'), broker: b, currency: 'USD', exchange: (position(e.symbol) || {}).exchange || 'NASDAQ', detected_at: NOW.toISOString(), status: 'pending', source: 'upload', ...e }));
      const c = conn(b); c.status = 'connected'; c.last_synced_at = NOW.toISOString(); c.last_file = u.fileName;
      ui.upload = null;
      go('#/home');
      toast(`Imported ${d.parsed.length} holdings from ${BROKERS[b].name}. ${events.length} change${events.length === 1 ? '' : 's'} to explain.`);
    },

    // ----- capture -----
    setCaptureText(v) { ui.capture.text = v; const b = $('#draftbtn'); if (b) b.disabled = !v.trim(); },
    captureStance(v) { ui.capture.stance = v; render(); },
    useExample() { const se = db.sync_events.find((s) => s.id === ui.capture.seId); ui.capture.text = ui.capture.mode === 'new' ? exampleFor(se) : exampleFor({ ...se, symbol: '' }); render(); },
    recordVoice() {
      const c = ui.capture; if (c.recording) return;
      c.recording = true; render();
      setTimeout(() => { c.recording = false; const se = db.sync_events.find((s) => s.id === c.seId); c.text = c.mode === 'new' ? exampleFor(se) : exampleFor({ ...se, symbol: '' }); render(); toast('Voice note transcribed'); }, 1600);
    },
    // POST /theses/draft { raw_reason } -> AI draft + trigger proposals
    draftThesis() {
      const c = ui.capture;
      const se = db.sync_events.find((s) => s.id === c.seId);
      const first = c.text.split(/(?<=[.!?])\s/)[0].slice(0, 140);
      c.draft = structuredClone(DRAFTS[se.symbol] || { summary: first, assumptions: ['The main reason above keeps holding', 'Results over the next year back it up'], change_my_mind: ['The main reason above stops being true'], horizon: '1–2 years' });
      const usd = se.currency === 'USD';
      c.proposals = [
        { type: 'event', label: usd ? 'Quarterly earnings released' : 'Quarterly results announced', why: 'to check the numbers your thesis depends on', on: true },
        se.type === 'WATCH' ? { type: 'pct_move', label: 'Falls 10% from today’s price', why: 'a possible entry point to re-check your thesis', on: true }
          : { type: 'pct_move', label: 'Falls 20% below my average', why: 'a big move worth re-reading your thesis', on: true },
        { type: 'time', label: 'Review in 6 months', why: 'a regular check on a long holding', on: false },
      ];
      c.step = 2; render();
    },
    editDraft(k, v) { ui.capture.draft[k] = ['assumptions', 'change_my_mind'].includes(k) ? v.split('\n').filter((x) => x.trim()) : v; },
    setHorizon(v) { ui.capture.draft.horizon = v; render(); },
    captureStep(n) { ui.capture.step = n; render(); },
    toggleProposal(i) { ui.capture.proposals[i].on = !ui.capture.proposals[i].on; },
    dismissSync(seId) { db.sync_events.find((s) => s.id === seId).status = 'done'; go('#/home'); },
    skipCapture() {
      const se = db.sync_events.find((x) => x.id === (ui.capture || {}).seId);
      if (se && ['WATCH', 'THESIS'].includes(se.type)) { se.status = 'done'; return go(`#/stock/${se.symbol}`); }
      toast('We’ll remind you next time you open Investor Buddy'); go('#/home');
    },
    // start a thesis for a stock with no pending trade (watchlist, or an old holding)
    startThesis(sym) {
      const p = position(sym); const i = inst(sym);
      const se = { id: id('se'), type: p ? 'THESIS' : 'WATCH', broker: p ? p.lots[0].broker : null, currency: i.currency, exchange: i.exchange, symbol: sym, quantity: p ? p.quantity : 0, price: p ? +p.average_price.toFixed(2) : null, detected_at: NOW.toISOString(), status: 'pending', source: 'manual' };
      db.sync_events.push(se);
      go(`#/capture/${se.id}`);
    },
    // POST /theses + POST /triggers (Kite alerts for NSE/BSE price types, price watch for US)
    saveCapture() {
      const c = ui.capture;
      const se = db.sync_events.find((s) => s.id === c.seId);
      const old = thesisBySym(se.symbol); // a closed thesis is replaced by a fresh one
      if (old) old.symbol = `${old.symbol}·closed`;
      const tid = id('th');
      db.theses.push({ id: tid, symbol: se.symbol, status: 'intact', created_at: NOW.toISOString(), raw_reason: c.text, ...c.draft });
      db.holdings.filter((h) => h.symbol === se.symbol).forEach((h) => { h.thesis_id = tid; });
      db.notes.filter((n) => n.symbol === se.symbol && !n.thesis_id).forEach((n) => { n.thesis_id = tid; }); // earlier notes join the thesis
      const p = position(se.symbol);
      const ref = p ? p.average_price : db.quotes[se.symbol].ltp;
      const drop = p ? 0.8 : 0.9;
      c.proposals.filter((x) => x.on).forEach((x) => {
        const runs = runsOnFor(x.type, se.symbol);
        const trig = { id: id('t'), thesis_id: tid, symbol: se.symbol, type: x.type, runs_on: runs, status: 'active', label: x.label, params: {}, created_at: NOW.toISOString() };
        if (x.type === 'event') trig.params = { event: 'results', expected_on: inDays(45) };
        if (x.type === 'time') trig.params = { review_on: inDays(180) };
        if (x.type === 'pct_move') trig.params = { direction: 'down', percent: p ? 20 : 10, reference: p ? 'average_price' : 'price_at_creation', level: +(ref * drop).toFixed(2) };
        if (runs === 'kite_alert') trig.kite_alert_name = `IB·${tid}·${trig.id}`;
        db.triggers.push(trig);
      });
      se.status = 'done'; ui.capture = null; ui.stockTab = 'thesis';
      go(`#/stock/${se.symbol}`);
      toast(`Thesis saved. ${instMarket(se.symbol) === 'IN' && live('zerodha') ? 'Price triggers created as Kite alerts.' : 'Price triggers are on Investor Buddy’s price watch.'}`);
    },
    // POST /theses/:id/notes + decision (added / trimmed / sold)
    saveTradeNote() {
      const c = ui.capture;
      const se = db.sync_events.find((s) => s.id === c.seId);
      const th = thesisBySym(se.symbol);
      const p = position(se.symbol);
      const what = se.type === 'BUY' ? `Added ${se.quantity} shares${se.price ? ` at ${money(se.price, se.currency)}` : ''} on ${BROKERS[se.broker].name}.` : `Sold ${se.quantity} shares on ${BROKERS[se.broker].name}.`;
      const tn = { id: id('n'), thesis_id: th.id, symbol: se.symbol, created_at: stamp(), kind: 'text', stance: c.stance, body: `${what} ${c.text}`.trim() };
      db.notes.push(tn); persistNote(tn);
      const decision = se.type === 'BUY' ? 'added' : p ? 'trimmed' : 'sold';
      db.decisions.push({ id: id('d'), thesis_id: th.id, trigger_event_id: null, decision, comment: `${what} ${c.text}`.trim(), created_at: NOW.toISOString() });
      if (decision === 'sold') {
        th.status = 'closed';
        triggersOf(th.id).filter((t) => ['active', 'proposed'].includes(t.status)).forEach((t) => { t.status = 'dismissed'; });
      }
      se.status = 'done'; ui.capture = null; ui.stockTab = 'history';
      go(`#/stock/${se.symbol}`);
      toast(decision === 'sold' ? 'Saved. Thesis closed and its triggers turned off.' : 'Saved to the stock’s record');
    },

    // ----- modals -----
    closeModal() { ui.modal = null; renderModal(); },
    modalField(k, v) { ui.modal[k] = v; },
    openNote(sym) { ui.modal = { kind: 'note', sym, kind2: 'text', stance: 'neutral', body: '', url: '' }; renderModal(); },
    noteKind(v) { ui.modal.kind2 = v; renderModal(); },
    noteStance(v) { ui.modal.stance = v; renderModal(); },
    // POST /theses/:id/notes -> returns optional AI trigger proposal
    saveNote() {
      const m = ui.modal;
      if (!m.body.trim()) return toast('Write something first');
      if (m.kind2 === 'link' && !/^https?:\/\/\S+$/i.test((m.url || '').trim())) return toast('Add the link (starting with https://)');
      const trig = addNote(m.sym, { kind: m.kind2, stance: m.stance, body: m.body, url: m.url || undefined });
      afterNote(m.sym, trig, 'Note saved', true);
    },
    searchNotes(v) {
      ui.noteSearch = v;
      const pos = document.activeElement && document.activeElement.selectionStart;
      render();
      const i = document.querySelector('.pagehead input'); if (i) { i.focus(); i.setSelectionRange(pos, pos); }
    },
    // inline box under the stock chart
    quickNote(sym) {
      const el = $('#qn'); const body = el && el.value.trim();
      if (!body) return toast('Write something first');
      const trig = addNote(sym, { kind: 'text', stance: 'neutral', body });
      afterNote(sym, trig, 'Note added', true);
    },
    // thought bubble pinned to a chart point
    bubbleStance(v) { ui.bubble.stance = v; document.querySelectorAll('.bubble .stance-seg .seg button').forEach((b) => b.classList.toggle('on', b.getAttribute('onclick').includes(`'${v}'`))); },
    bubbleIntent(v) {
      ui.bubble.intent = v;
      document.querySelectorAll('.bubble .intent-seg button').forEach((b) => { const on = b.getAttribute('onclick').includes(`'${v}'`); b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
      const t = $('#bubble-text'); if (t) t.focus();
    },
    closeBubble,
    bubbleEdit(nid) { editState(nid); renderBubble(); },
    // ----- edit a note in the notes list -----
    editNoteStart(nid) {
      const n = db.notes.find((x) => x.id === nid); if (!n) return;
      ui.noteEdit = { id: n.id, body: n.body, intent: n.intent || null, stance: n.stance || 'neutral' };
      render();
      setTimeout(() => { const t = $('#note-edit-text'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }, 0);
    },
    editNoteSet(k, v, quiet) { if (!ui.noteEdit) return; ui.noteEdit[k] = v; if (!quiet) render(); },
    editNoteStance(v) { actions.editNoteSet('stance', v); },
    editNoteCancel() { ui.noteEdit = null; render(); },
    editNoteSave() {
      const e = ui.noteEdit; if (!e) return;
      const n = db.notes.find((x) => x.id === e.id);
      if (!e.body.trim()) return toast('Write something first');
      ui.noteEdit = null;
      if (n) editNote(n, { body: e.body.trim(), intent: e.intent, stance: e.stance }); else render();
    },
    editNoteDelete() {
      const n = ui.noteEdit && db.notes.find((x) => x.id === ui.noteEdit.id);
      if (!n || !confirm('Delete this note? This can’t be undone.')) return;
      ui.noteEdit = null;
      removeNote(n);
    },
    bubbleNew() { newState(); renderBubble(); },
    bubbleList() { ui.bubble.mode = 'list'; renderBubble(); },
    deleteBubbleNote() {
      const n = db.notes.find((x) => x.id === ui.bubble.editId);
      if (!n || !confirm('Delete this note? This can’t be undone.')) return;
      closeBubble();
      removeNote(n);
    },
    saveBubble() {
      const b = ui.bubble; const body = ($('#bubble-text') || {}).value || '';
      if (!body.trim()) return toast('Write something first');
      if (b.mode === 'edit') {
        const n = db.notes.find((x) => x.id === b.editId);
        closeBubble();
        if (n) editNote(n, { body: body.trim(), intent: b.intent, stance: b.stance });
        return;
      }
      const trig = addNote(b.sym, { kind: 'text', stance: b.stance, intent: b.intent, body: body.trim(), anchor: { date: b.date, price: b.price } });
      closeBubble();
      afterNote(b.sym, trig, `💭 ${INTENT_LABEL[b.intent]} note pinned to ${fmtDate(b.date)}`, true);
    },

    // ----- dashboard membership: PUT /dashboard -----
    // Server mode: holdings and stocks already in the database are added here; new US stocks come from Market data.
    openAddStock() { ui.modal = { kind: 'addstock', q: '' }; renderModal(); setTimeout(() => { const i = $('#as-q'); if (i) i.focus(); }, 0); },
    searchStocks(v) { ui.modal.q = v; $('#as-results').innerHTML = addStockResults(v); },
    // POST /api/dashboard/add { symbol }
    addToDashboard(sym, silent) {
      if (isWatched(sym)) return;
      const w = { symbol: sym, added_at: stamp() };
      db.dashboard.watchlist.push(w);
      if (ui.modal && ui.modal.kind === 'addstock') $('#as-results').innerHTML = addStockResults(ui.modal.q);
      render();
      if (!silent) toast(`${sym} added to your Hub`, () => { actions.removeFromDashboard(sym, true); });
      if (API) api('/api/dashboard/add', { symbol: sym }).catch((e) => {
        db.dashboard.watchlist = db.dashboard.watchlist.filter((x) => x !== w); render(); toast(`${sym} not added: ${esc(e.message)}`);
      });
    },
    // POST /api/market/untrack { ticker }: takes it off the Hub; holdings, notes and prices are kept
    removeFromDashboard(sym, silent) {
      if (!isWatched(sym)) return;
      db.dashboard.watchlist = db.dashboard.watchlist.filter((x) => x.symbol !== sym);
      if (API) liveCall('/api/market/untrack', { ticker: sym });
      render();
      const p = position(sym);
      if (!silent) toast(`${sym} removed from the Hub.${p ? ` You still hold it (${p.lots.map((l) => BROKERS[l.broker].name).join(' and ')}).` : ''} Notes${thesisBySym(sym) ? ' and thesis' : ''} are kept.`,
        () => actions.addToDashboard(sym, true));
    },
    undo() { const f = undoFn; undoFn = null; document.querySelectorAll('.toast').forEach((t) => t.remove()); if (f) f(); },
    openNewTrigger(sym) { ui.modal = { kind: 'trigger', sym, type: 'pct_move', direction: 'down', percent: 15, level: '', days: 90, event: 'results' }; renderModal(); },
    ntType(v) { ui.modal.type = v; renderModal(); },
    ntDirection(v) { ui.modal.direction = v; renderModal(); },
    ntDays(v) { ui.modal.days = +v; renderModal(); },
    saveNewTrigger() {
      const t = ui.modal; const th = thesisBySym(t.sym); const p = position(t.sym); const ccy = ccyOf(t.sym);
      const avg = p ? p.average_price : 0;
      let label, params;
      if (t.type === 'pct_move') { label = `${t.direction === 'down' ? 'Falls' : 'Rises'} ${t.percent}% ${t.direction === 'down' ? 'below' : 'above'} my average`; params = { direction: t.direction, percent: +t.percent, reference: 'average_price', level: +(avg * (1 + (t.direction === 'down' ? -1 : 1) * t.percent / 100)).toFixed(2) }; }
      else if (t.type === 'price') { if (!t.level) return toast('Enter a price'); label = `${t.direction === 'down' ? 'Falls below' : 'Rises above'} ${money(t.level, ccy)}`; params = { direction: t.direction, level: +t.level }; }
      else if (t.type === 'target') { if (!t.level) return toast('Enter a target'); label = `Reaches my target of ${money(t.level, ccy)}`; params = { direction: 'up', level: +t.level }; }
      else if (t.type === 'time') { label = `Review in ${t.days < 365 ? Math.round(t.days / 30) + ' months' : '1 year'}`; params = { review_on: inDays(+t.days) }; }
      else { label = { results: ccy === 'USD' ? 'Quarterly earnings released' : 'Quarterly results announced', business_update: 'Business update released', dividend: 'Dividend / corporate action', agm: ccy === 'USD' ? 'Investor day / shareholder meeting' : 'AGM or analyst meet' }[t.event]; params = { event: t.event, expected_on: inDays(40) }; }
      const trig = { id: id('t'), thesis_id: th.id, symbol: t.sym, type: t.type, runs_on: runsOnFor(t.type, t.sym), status: 'proposed', label, params, created_at: NOW.toISOString() };
      db.triggers.push(trig);
      ui.modal = null; ui.stockTab = 'triggers';
      actions.confirmTrigger(trig.id);
    },

    // ----- triggers -----
    filterTriggers(k) { ui.triggerFilter = k; render(); },
    // POST /triggers/:id/confirm -> kite_alert: backend calls Kite Alerts API; price_watch: backend registers with its price monitor
    confirmTrigger(tid) {
      const t = db.triggers.find((x) => x.id === tid);
      t.status = 'active';
      if (t.runs_on === 'kite_alert') t.kite_alert_name = `IB·${t.thesis_id}·${t.id}`;
      render();
      toast({ kite_alert: 'Created as an alert in your Kite account', price_watch: 'On Investor Buddy’s price watch. You’ll be notified when it hits.' }[t.runs_on] || 'Trigger on. Investor Buddy will notify you.');
    },
    // DELETE /triggers/:id (also deletes the Kite alert if any)
    dismissTrigger(tid) {
      const t = db.triggers.find((x) => x.id === tid);
      const wasActive = t.status === 'active';
      t.status = 'dismissed'; render();
      toast(wasActive && t.runs_on === 'kite_alert' ? 'Trigger off. Kite alert deleted.' : 'Trigger off');
    },

    // POST /theses/:id/briefs
    generateBrief(sym, inline) {
      const th = thesisBySym(sym);
      ui.briefLoading = !inline; if (!inline) render();
      setTimeout(() => {
        db.briefs[th.id] = db.briefs[th.id] ? { ...db.briefs[th.id], generated_at: NOW.toISOString() } : {
          generated_at: NOW.toISOString(), since: th.created_at,
          summary: 'No change-my-mind condition has been met. Recent news is mostly in line with your thesis.',
          assumption_checks: th.assumptions.map((a, i) => ({ assumption: a, verdict: i === th.assumptions.length - 1 ? 'at_risk' : 'holds' })),
          items: [
            { headline: `[Sample] Quarterly ${ccyOf(sym) === 'USD' ? 'earnings' : 'results'} in line with estimates`, source: 'Company filing', date: inDays(-20), impact: 'supports' },
            { headline: '[Sample] Sector peers report slower demand', source: 'News', date: inDays(-8), impact: 'challenges' },
          ],
        };
        ui.briefLoading = false; render();
      }, inline ? 400 : 1200);
    },

    // ----- review: POST /trigger-events/:id/decision -----
    pickDecision(eid, d) { ui.review[eid].decision = d; render(); },
    pickSnooze(eid, d) { ui.review[eid].snooze = +d; render(); },
    reviewComment(eid, v) { ui.review[eid].comment = v; },
    recordDecision(eid) {
      const e = db.trigger_events.find((x) => x.id === eid);
      const r = ui.review[eid];
      const th = thesisById(e.thesis_id);
      db.decisions.push({ id: id('d'), thesis_id: th.id, trigger_event_id: eid, decision: r.decision, comment: r.comment, created_at: NOW.toISOString() });
      e.status = 'reviewed'; e.decision = r.decision;
      th.status = r.decision === 'plan_to_sell' ? 'weakening' : 'intact';
      if (r.decision === 'snooze') db.triggers.push({ id: id('t'), thesis_id: th.id, symbol: th.symbol, type: 'time', runs_on: 'scheduler', status: 'active', label: 'Snoozed review', params: { review_on: inDays(r.snooze) }, created_at: NOW.toISOString() });
      toast(`Recorded: ${DECISION_LABEL[r.decision]}`);
      if (r.decision === 'revise') { ui.stockTab = 'thesis'; showModal({ kind: 'revise', sym: th.symbol }, `#/stock/${th.symbol}`); }
      else go('#/inbox');
    },

    // PATCH /theses/:id
    reviseThesis(sym) { ui.modal = { kind: 'revise', sym }; renderModal(); },
    saveRevision(sym) {
      const th = thesisBySym(sym);
      const lines = (s) => $(s).value.split('\n').filter((x) => x.trim());
      th.summary = $('#rv-sum').value; th.assumptions = lines('#rv-as'); th.change_my_mind = lines('#rv-cm');
      db.decisions.push({ id: id('d'), thesis_id: th.id, trigger_event_id: null, decision: 'revise', comment: 'Thesis revised.', created_at: NOW.toISOString() });
      ui.modal = null; render(); toast('Thesis revised');
    },
  };

  // POST /notes { symbol, kind, stance, body, url?, anchor? } -> note (+ optional AI trigger proposal if a thesis exists)
  function addNote(sym, fields) {
    const th0 = thesisBySym(sym);
    const th = th0 && th0.status !== 'closed' ? th0 : null;
    const note = { id: id('n'), thesis_id: th ? th.id : null, symbol: sym, created_at: stamp(), ...fields };
    db.notes.push(note);
    persistNote(note);
    if (!th) return null;
    if (fields.stance === 'weakens' && th.status === 'intact') th.status = 'weakening';
    const prop = proposeFromNote(fields.body, position(sym), ccyOf(sym));
    if (!prop) return null;
    const trig = { id: id('t'), thesis_id: th.id, symbol: sym, status: 'proposed', origin_note_id: note.id, created_at: NOW.toISOString(), runs_on: runsOnFor(prop.type, sym), ...prop };
    db.triggers.push(trig);
    return trig;
  }
  // API mode: save the note to Postgres (POST /api/notes). Shown at once; takes the server id when saved,
  // and is taken back out with a message if the server refuses it.
  function persistNote(note) {
    if (!API) return;
    const tmp = note.id;
    api('/api/notes', { symbol: note.symbol, kind: note.kind, stance: note.stance, intent: note.intent || null, body: note.body, url: note.url, anchor: note.anchor })
      .then(({ note: saved }) => {
        Object.assign(note, { id: saved.id, created_at: saved.created_at });
        db.triggers.forEach((t) => { if (t.origin_note_id === tmp) t.origin_note_id = saved.id; });
      })
      .catch((e) => {
        db.notes = db.notes.filter((n) => n !== note);
        render();
        toast(`Note not saved: ${esc(e.message)}`);
      });
  }
  // Edit a note in place (API mode: POST /api/notes/update). Shown at once; put back if the server refuses.
  const savedId = (nid) => !API || /^[0-9a-f-]{36}$/i.test(nid);
  function editNote(n, changes) {
    if (!savedId(n.id)) return toast('This note is still being saved. Try again in a moment.');
    const before = { body: n.body, intent: n.intent, stance: n.stance };
    Object.assign(n, changes);
    render(); toast('Note updated');
    if (!API) return;
    api('/api/notes/update', { id: n.id, ...changes })
      .then(({ note: saved }) => Object.assign(n, { body: saved.body, intent: saved.intent, stance: saved.stance }))
      .catch((e) => { Object.assign(n, before); render(); toast(`Changes not saved: ${esc(e.message)}`); });
  }
  // Delete a note (API mode: POST /api/notes/delete).
  function removeNote(n) {
    if (!savedId(n.id)) return toast('This note is still being saved. Try again in a moment.');
    db.notes = db.notes.filter((x) => x !== n);
    render(); toast('Note deleted');
    if (!API) return;
    api('/api/notes/delete', { id: n.id }).catch((e) => { db.notes.push(n); render(); toast(`Note not deleted: ${esc(e.message)}`); });
  }
  // after saving: stay where the user is (dashboard or stock page); show an AI trigger proposal if there is one
  function afterNote(sym, trig, msg, stay) {
    const onStock = location.hash === `#/stock/${sym}`;
    if (onStock) ui.stockTab = 'notes';
    const target = stay || onStock ? null : `#/stock/${sym}`;
    if (trig) showModal({ kind: 'proposal', tid: trig.id }, target);
    else { ui.modal = null; if (target) go(target); else render(); toast(msg); }
  }
  // Add-stock list: your holdings not on the Hub first, then other stocks (mock list, or stocks already in the database).
  function addStockResults(q) {
    const t = q.trim().toLowerCase();
    const match = (sym, name) => !t || sym.toLowerCase().includes(t) || String(name || '').toLowerCase().includes(t);
    const held = positions().filter((p) => match(p.symbol, inst(p.symbol).name));
    const others = db.instruments.filter((i) => !position(i.symbol) && match(i.symbol, i.name));
    const row = (sym, name, exchange, sub, isHeld) => {
      const btn = isWatched(sym) ? '<span class="meta">On Hub ✓</span>' : `<button class="btn small ${isHeld ? 'primary' : 'secondary'}" onclick="App.addToDashboard('${esc(sym)}')">＋ Add</button>`;
      return `<div class="as-row"><div class="grow"><b>${esc(sym)}</b> <span class="meta">${esc(name || '')}</span><div class="meta">${esc(exchange)} · ${marketOf(exchange) === 'IN' ? 'India' : 'US'}${sub}</div></div>${btn}</div>`;
    };
    const parts = [];
    if (held.length) parts.push(`<div class="as-group">Your holdings</div>` + held.map((p) => row(p.symbol, inst(p.symbol).name, p.exchange, ` · you hold ${p.quantity} (${p.lots.map((l) => BROKERS[l.broker].name).join(', ')})`, true)).join(''));
    if (others.length) parts.push(`<div class="as-group">${API ? 'Other stocks in your account' : 'Other stocks'}</div>` + others.map((i) => row(i.symbol, i.name, i.exchange, '', false)).join(''));
    if (!parts.length) return `<div class="empty">No match for “${esc(q)}”.${API ? ' New US stocks are added on <a href="/market.html">Market data</a>.' : ''}</div>`;
    return parts.join('');
  }

  // Mock of the AI step that turns a note into a trigger proposal.
  function proposeFromNote(text, p, ccy) {
    const avg = p ? p.average_price : 0;
    const pm = text.match(/(\d{1,2})\s?%/);
    if (pm && p) {
      const n = +pm[1]; const up = /rise|up|gain/i.test(text) && !/drop|fall|down/i.test(text);
      return { type: 'pct_move', label: `${up ? 'Rises' : 'Falls'} ${n}% ${up ? 'above' : 'below'} my average`, params: { direction: up ? 'up' : 'down', percent: n, reference: 'average_price', level: +(avg * (1 + (up ? 1 : -1) * n / 100)).toFixed(2) }, ai_reason: `You mentioned a ${n}% move.` };
    }
    const price = text.match(/[₹$]\s?([\d,]+(?:\.\d+)?)/);
    if (price) { const lvl = +price[1].replace(/,/g, ''); return { type: 'price', label: `Crosses ${money(lvl, ccy)}`, params: { direction: lvl < avg ? 'down' : 'up', level: lvl }, ai_reason: `You mentioned ${money(lvl, ccy)}.` }; }
    if (/result|earning|quarter|\bq[1-4]\b/i.test(text)) return { type: 'event', label: ccy === 'USD' ? 'Next quarterly earnings released' : 'Next quarterly results announced', params: { event: 'results', expected_on: inDays(40) }, ai_reason: 'You want to check this against the next results.' };
    if (/month|review|revisit|week|later/i.test(text)) return { type: 'time', label: 'Review in 3 months', params: { review_on: inDays(90) }, ai_reason: 'You asked to come back to this later.' };
    return null;
  }

  render();
  if (API) {
    // Profiles (server mode): /profile.js asks "Who's using Investor Buddy?" until one is picked;
    // then only that profile's data is loaded.
    const sc = document.createElement('script');
    sc.src = '/profile.js';
    sc.onload = () => { window.IBProfile.ready.then(loadHub); };
    sc.onerror = () => { hub.loading = false; hub.error = 'Cannot load profiles from the server. Is npm start still running?'; render(); };
    document.head.appendChild(sc);
    window.addEventListener('ib-profile-renamed', (e) => { db.user.name = e.detail.name; render(); });
  }
  return actions;
})();
