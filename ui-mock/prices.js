// Mock daily price history for the dashboard charts.
//
// SOURCE: a licensed market-data feed (vendor TBD), NOT Kite. Kite Connect market
// data can't be redisplayed on another platform, so charts in Investor Buddy must come
// from a separately licensed feed. Shape stands in for:
//   GET /prices/:symbol?from=YYYY-MM-DD   -> { symbol, source, candles: [{ date, close }] }
//   GET /quotes?symbols=A,B               -> { [symbol]: { ltp, prev_close, as_of } }
//
// Series are generated deterministically: seeded random walks pinned to anchor
// prices so the story in data.js holds (e.g. ASIANPAINT crossed below ₹2,450 two
// days ago, which fired trigger t_06).

(() => {
  const TODAY = new Date('2026-12-11T00:00:00+05:30');
  const DAY = 86400000;

  // [daysAgo, price] anchors per symbol
  const ANCHORS = {
    HDFCBANK: [[420, 1580], [300, 1650], [200, 1560], [100, 1690], [0, 1724]],
    TITAN: [[420, 3100], [220, 3280], [120, 3550], [60, 3420], [0, 3712]],
    POLYCAB: [[420, 4800], [130, 5925], [60, 6600], [0, 6390]],
    ASIANPAINT: [[420, 3150], [300, 2890], [150, 2700], [40, 2560], [4, 2495], [2, 2441], [0, 2421]],
    DMART: [[420, 4300], [75, 3995], [30, 3780], [0, 3870]],
    TRENT: [[420, 4900], [100, 6500], [1, 6840], [0, 6915]],
    // US (USD)
    MSFT: [[420, 390], [300, 405], [200, 430], [90, 438], [45, 455], [0, 468.2]],
    NVDA: [[420, 110], [400, 121.5], [250, 135], [120, 140], [60, 185], [0, 178.4]],
    GOOGL: [[420, 150], [200, 168], [100, 175], [60, 190], [0, 182.6]],
    AMZN: [[420, 175], [200, 190], [60, 225], [3, 218.4], [0, 221.3]], // not held yet: appears via the Vested sample upload
    // Not held — available to add to the dashboard as a watchlist stock
    INFY: [[420, 1720], [250, 1890], [120, 1610], [30, 1540], [0, 1585]],
    BAJFINANCE: [[420, 6900], [250, 7400], [100, 8600], [0, 8950]],
    AAPL: [[420, 215], [250, 198], [120, 225], [40, 238], [0, 232.5]],
  };
  const CURRENCY = { MSFT: 'USD', NVDA: 'USD', GOOGL: 'USD', AMZN: 'USD', AAPL: 'USD' };
  // GET /instruments?q=  (search for the "Add stock" box)
  const META = {
    HDFCBANK: ['HDFC Bank', 'NSE'], TITAN: ['Titan Company', 'NSE'], POLYCAB: ['Polycab India', 'NSE'], ASIANPAINT: ['Asian Paints', 'NSE'],
    DMART: ['Avenue Supermarts', 'NSE'], TRENT: ['Trent', 'NSE'], INFY: ['Infosys', 'NSE'], BAJFINANCE: ['Bajaj Finance', 'NSE'],
    MSFT: ['Microsoft', 'NASDAQ'], NVDA: ['NVIDIA', 'NASDAQ'], GOOGL: ['Alphabet (Class A)', 'NASDAQ'], AMZN: ['Amazon.com', 'NASDAQ'], AAPL: ['Apple', 'NASDAQ'],
  };

  function rng(seed) { // mulberry32
    return () => {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const gauss = (r) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());

  function series(sym, anchors) {
    const r = rng([...sym].reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
    const vol = 0.013;
    const pts = new Map(); // daysAgo -> close
    for (let i = 0; i < anchors.length - 1; i++) {
      const [d0, p0] = anchors[i];
      const [d1, p1] = anchors[i + 1];
      const n = d0 - d1;
      const walk = [0];
      for (let k = 1; k <= n; k++) walk.push(walk[k - 1] + vol * gauss(r));
      for (let k = 0; k <= n; k++) {
        const f = k / n;
        // Brownian bridge in log space between the two anchors
        const lp = Math.log(p0) + f * (Math.log(p1) - Math.log(p0)) + walk[k] - f * walk[n];
        pts.set(d0 - k, Math.exp(lp));
      }
    }
    // re-pin anchors exactly so the trigger story is consistent
    anchors.forEach(([d, p]) => pts.set(d, p));
    const candles = [];
    for (let d = anchors[0][0]; d >= 0; d--) {
      const date = new Date(TODAY.getTime() - d * DAY);
      const wd = date.getDay();
      if (wd === 0 || wd === 6) continue; // markets closed
      candles.push({ date: date.toISOString().slice(0, 10), close: Math.round(pts.get(d) * 20) / 20 });
    }
    return candles;
  }

  const prices = {};
  const quotes = {};
  // Extend every series back ~5 years (for the 3Y / 5Y chart ranges): older anchors at a lower price.
  const back = (a) => [[1830, +(a[0][1] * 0.58).toFixed(1)], [1300, +(a[0][1] * 0.74).toFixed(1)], [800, +(a[0][1] * 0.86).toFixed(1)], ...a];
  for (const [sym, a] of Object.entries(ANCHORS)) {
    const c = series(sym, back(a));
    prices[sym] = { symbol: sym, currency: CURRENCY[sym] || 'INR', source: 'licensed_feed', candles: c };
    quotes[sym] = { currency: CURRENCY[sym] || 'INR', ltp: c[c.length - 1].close, prev_close: c[c.length - 2].close, as_of: '2026-12-11T10:30:00+05:30' };
  }

  window.MOCK.instruments = Object.entries(META).map(([symbol, [name, exchange]]) => ({ symbol, name, exchange, currency: CURRENCY[symbol] || 'INR' }));
  window.MOCK.prices = prices;
  window.MOCK.quotes = quotes;
  window.MOCK.integrations.market_data = { provider: 'Licensed market-data feed (TBD)', status: 'ok', delay: '15 min delayed', covers: ['NSE', 'BSE', 'NASDAQ', 'NYSE', 'USD/INR'], note: 'Not Kite data' };
})();
