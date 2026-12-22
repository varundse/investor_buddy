// Mock data for the Investor Buddy UI.
// Each top-level key is shaped like a response the backend would return, so the
// shapes here double as a first draft of the API contract. Field names follow
// snake_case to match Kite Connect conventions.
//
// Ownership:
//   Brokers own holdings and every trade. Investor Buddy never places orders.
//     Zerodha  — Kite Connect API (OAuth, session ends 6 AM). Also owns price alerts for NSE/BSE stocks.
//     INDmoney — API connection, synced on open / on demand.
//     Vested   — no API: the user uploads a holdings CSV; Investor Buddy diffs it against the last upload.
//   Investor Buddy owns: theses, notes, triggers that aren't Kite alerts (time, event, and US price watch), briefs, decisions.
//   Licensed feeds: prices/charts and FX (see prices.js), events, news — India and US.
//
// One thesis per stock (symbol + exchange), even when it is held at more than one broker.

const TODAY = new Date('2026-12-11T10:30:00+05:30');
const daysAgo = (n) => new Date(TODAY.getTime() - n * 86400000).toISOString();
const daysAhead = (n) => new Date(TODAY.getTime() + n * 86400000).toISOString();

window.MOCK = {
  // GET /me
  user: {
    id: 'usr_01',
    name: 'Varun',
    email: 'varun@example.com',
    base_currency: 'INR',
  },

  // GET /connections
  // method: api_oauth | api | manual_upload
  connections: [
    { broker: 'zerodha', name: 'Zerodha', method: 'api_oauth', status: 'connected', account_id: 'AB1234', markets: ['NSE', 'BSE'],
      session_expires_at: '2026-12-12T06:00:00+05:30', last_synced_at: daysAgo(0), price_alerts: 'kite' },
    { broker: 'indmoney', name: 'INDmoney', method: 'api', status: 'connected', account_id: 'IND-55821', markets: ['NASDAQ', 'NYSE'],
      last_synced_at: new Date(TODAY.getTime() - 3 * 3600000).toISOString(), price_alerts: 'new_app' },
    { broker: 'vested', name: 'Vested', method: 'manual_upload', status: 'stale', account_id: null, markets: ['NASDAQ', 'NYSE'],
      last_synced_at: daysAgo(23), last_file: 'vested_holdings_2026-11-18.csv', stale_after_days: 14, price_alerts: 'new_app' },
  ],

  // GET /dashboard — which stocks the dashboard shows.
  // Only stocks added to the Hub appear (held or not). Holdings are not added automatically:
  // TRENT, a new buy, isn't on the Hub yet.
  dashboard: {
    hidden: [],
    watchlist: ['HDFCBANK', 'TITAN', 'POLYCAB', 'ASIANPAINT', 'DMART', 'MSFT', 'NVDA', 'GOOGL'].map((symbol) => ({ symbol, added_at: daysAgo(200) }))
      .concat([{ symbol: 'INFY', added_at: daysAgo(12) }]),
  },

  // GET /fx  (licensed feed)
  fx: { USDINR: 88.4, as_of: daysAgo(0) },

  // GET /holdings — one row per broker lot. fx_rate: rupees per $ from the import (USD lots: 1). Kite's last_price is NOT shown; quotes come from the licensed feed.
  holdings: [
    { broker: 'zerodha', currency: 'INR', symbol: 'HDFCBANK', exchange: 'NSE', quantity: 40, average_price: 1612.4, fx_rate: 83.6, first_bought_on: daysAgo(410), thesis_id: 'th_hdfc' },
    { broker: 'zerodha', currency: 'INR', symbol: 'TITAN', exchange: 'NSE', quantity: 15, average_price: 3280.0, fx_rate: 84.2, first_bought_on: daysAgo(220), thesis_id: 'th_titan' },
    { broker: 'zerodha', currency: 'INR', symbol: 'POLYCAB', exchange: 'NSE', quantity: 8, average_price: 5925.5, fx_rate: 85.9, first_bought_on: daysAgo(130), thesis_id: 'th_polycab' },
    { broker: 'zerodha', currency: 'INR', symbol: 'ASIANPAINT', exchange: 'NSE', quantity: 12, average_price: 2890.0, fx_rate: 83.1, first_bought_on: daysAgo(300), thesis_id: 'th_asian' },
    { broker: 'zerodha', currency: 'INR', symbol: 'DMART', exchange: 'NSE', quantity: 10, average_price: 3995.0, fx_rate: 86.3, first_bought_on: daysAgo(75), thesis_id: 'th_dmart' },
    { broker: 'zerodha', currency: 'INR', symbol: 'TRENT', exchange: 'NSE', quantity: 6, average_price: 6840.0, fx_rate: 88.4, first_bought_on: daysAgo(1), thesis_id: null },
    // US — Vested (from last CSV upload) and INDmoney (API). MSFT is held at both.
    { broker: 'vested', currency: 'USD', symbol: 'MSFT', exchange: 'NASDAQ', quantity: 4, average_price: 405.0, first_bought_on: daysAgo(300), thesis_id: 'th_msft' },
    { broker: 'vested', currency: 'USD', symbol: 'NVDA', exchange: 'NASDAQ', quantity: 12, average_price: 121.5, first_bought_on: daysAgo(400), thesis_id: 'th_nvda' },
    { broker: 'indmoney', currency: 'USD', symbol: 'MSFT', exchange: 'NASDAQ', quantity: 2, average_price: 438.0, first_bought_on: daysAgo(150), thesis_id: 'th_msft' },
    { broker: 'indmoney', currency: 'USD', symbol: 'GOOGL', exchange: 'NASDAQ', quantity: 8, average_price: 168.0, first_bought_on: daysAgo(200), thesis_id: 'th_googl' },
  ],

  // GET /trades?symbol=  — executed buys/sells, one row per order fill.
  // Zerodha/INDmoney: from the broker API on sync. Vested: inferred from the upload diff (dated the upload day).
  // Notes show a Bought/Sold tag when a trade in the same stock happened on the day the note was written.
  trades: [
    { id: 'tr_01', symbol: 'HDFCBANK', broker: 'zerodha', side: 'BUY', quantity: 30, price: 1599.2, executed_at: daysAgo(410) },
    { id: 'tr_13', symbol: 'HDFCBANK', broker: 'zerodha', side: 'BUY', quantity: 10, price: 1652.0, executed_at: daysAgo(5) },
    { id: 'tr_02', symbol: 'ASIANPAINT', broker: 'zerodha', side: 'BUY', quantity: 24, price: 2890.0, executed_at: daysAgo(300) },
    { id: 'tr_14', symbol: 'ASIANPAINT', broker: 'zerodha', side: 'SELL', quantity: 12, price: 2438.5, executed_at: daysAgo(2) },
    { id: 'tr_03', symbol: 'TITAN', broker: 'zerodha', side: 'BUY', quantity: 10, price: 3155.0, executed_at: daysAgo(220) },
    { id: 'tr_15', symbol: 'TITAN', broker: 'zerodha', side: 'BUY', quantity: 3, price: 3518.0, executed_at: daysAgo(12) },
    { id: 'tr_16', symbol: 'TITAN', broker: 'zerodha', side: 'BUY', quantity: 2, price: 3548.0, executed_at: daysAgo(12) },
    { id: 'tr_04', symbol: 'POLYCAB', broker: 'zerodha', side: 'BUY', quantity: 6, price: 5890.0, executed_at: daysAgo(130) },
    { id: 'tr_05', symbol: 'POLYCAB', broker: 'zerodha', side: 'BUY', quantity: 4, price: 5978.75, executed_at: daysAgo(130) },
    { id: 'tr_06', symbol: 'POLYCAB', broker: 'zerodha', side: 'SELL', quantity: 2, price: 6612.0, executed_at: daysAgo(60) },
    { id: 'tr_07', symbol: 'DMART', broker: 'zerodha', side: 'BUY', quantity: 10, price: 3995.0, executed_at: daysAgo(75) },
    { id: 'tr_08', symbol: 'TRENT', broker: 'zerodha', side: 'BUY', quantity: 6, price: 6840.0, executed_at: daysAgo(1) },
    { id: 'tr_09', symbol: 'NVDA', broker: 'vested', side: 'BUY', quantity: 12, price: 121.5, executed_at: daysAgo(400) },
    { id: 'tr_10', symbol: 'MSFT', broker: 'vested', side: 'BUY', quantity: 4, price: 405.0, executed_at: daysAgo(300) },
    { id: 'tr_11', symbol: 'GOOGL', broker: 'indmoney', side: 'BUY', quantity: 8, price: 168.0, executed_at: daysAgo(200) },
    { id: 'tr_12', symbol: 'MSFT', broker: 'indmoney', side: 'BUY', quantity: 2, price: 438.0, executed_at: daysAgo(150) },
  ],

  // GET /sync/events?status=pending
  // Produced when a sync compares holdings and finds a new buy or sell.
  sync_events: [
    { id: 'se_01', type: 'BUY', broker: 'zerodha', currency: 'INR', symbol: 'TRENT', exchange: 'NSE', quantity: 6, price: 6840.0, detected_at: daysAgo(0), status: 'pending' },
  ],

  // GET /theses
  // status: intact | review (a trigger fired, awaiting decision) | weakening | closed
  theses: [
    {
      id: 'th_hdfc', symbol: 'HDFCBANK', status: 'intact', created_at: daysAgo(410),
      raw_reason: 'Merger pain is priced in. Deposit growth should catch up within 2 years and margins recover.',
      summary: 'Post-merger margin recovery as deposit growth catches up with loans.',
      assumptions: [
        'Deposit growth outpaces loan growth by FY28',
        'Net interest margin returns above 3.6%',
        'No major asset-quality shock from the merged book',
      ],
      change_my_mind: [
        'Two straight quarters of deposit growth below loan growth',
        'Gross NPA rises above 1.6%',
      ],
      horizon: '2–3 years',
    },
    {
      id: 'th_titan', symbol: 'TITAN', status: 'review', created_at: daysAgo(220),
      raw_reason: 'Jewellery shift from unorganised to organised is a decade-long trend. Titan is the brand leader.',
      summary: 'Long runway from the shift to organised jewellery retail, led by Tanishq.',
      assumptions: [
        'Organised share of jewellery keeps rising',
        'Store expansion continues at 10%+ a year',
        'Gold price swings don’t hurt demand for long',
      ],
      change_my_mind: [
        'Jewellery revenue growth below 10% for two quarters',
        'Management signals a slowdown in store openings',
      ],
      horizon: '5+ years',
    },
    {
      id: 'th_polycab', symbol: 'POLYCAB', status: 'intact', created_at: daysAgo(130),
      raw_reason: 'Capex cycle + real-estate upcycle means wires & cables demand. FMEG business is an option on top.',
      summary: 'Wires and cables demand from the capex and housing cycle, with FMEG as upside.',
      assumptions: [
        'Infra and housing capex stays strong for 2+ years',
        'Copper price pass-through holds margins',
      ],
      change_my_mind: [
        'EBITDA margin falls below 11%',
        'Government capex is cut in the budget',
      ],
      horizon: '2 years',
    },
    {
      id: 'th_asian', symbol: 'ASIANPAINT', status: 'weakening', created_at: daysAgo(300),
      raw_reason: 'Dominant distribution moat. New entrants will take years to dent it.',
      summary: 'Distribution moat protects share against new paint entrants.',
      assumptions: [
        'Market share stays above 50%',
        'New entrants can’t match dealer reach within 3 years',
      ],
      change_my_mind: [
        'Market share loss of more than 3 points',
        'Gross margin falls below 40% for two quarters',
      ],
      horizon: '3 years',
    },
    {
      id: 'th_dmart', symbol: 'DMART', status: 'intact', created_at: daysAgo(75),
      raw_reason: 'Lowest-cost retailer. Owns stores. Quick commerce fear is overdone for monthly baskets.',
      summary: 'Low-cost, owned-store retail model resilient to quick commerce for monthly shopping.',
      assumptions: [
        'Same-store sales growth stays above 8%',
        'Quick commerce stays focused on top-up baskets',
      ],
      change_my_mind: [
        'Same-store growth below 5% for two quarters',
      ],
      horizon: '3–5 years',
    },
    {
      id: 'th_msft', symbol: 'MSFT', status: 'review', created_at: daysAgo(300),
      raw_reason: 'Azure keeps taking share and Copilot gives them a new way to charge every Office seat.',
      summary: 'Azure share gains plus Copilot pricing on the Office base.',
      assumptions: ['Azure growth stays above 25%', 'Copilot attach grows across enterprise seats', 'AI capex earns a return within 3 years'],
      change_my_mind: ['Azure growth below 20% for two quarters', 'Capex keeps rising while cloud margins fall'],
      horizon: '3–5 years',
    },
    {
      id: 'th_nvda', symbol: 'NVDA', status: 'intact', created_at: daysAgo(400),
      raw_reason: 'Every big cloud is spending on AI data centres and NVIDIA has the chips and the software (CUDA).',
      summary: 'Data-centre AI spending, with CUDA as the moat.',
      assumptions: ['Hyperscaler capex keeps growing', 'Custom chips stay a small share of AI training', 'Gross margin stays above 70%'],
      change_my_mind: ['Two big clouds cut capex guidance', 'Gross margin below 65%'],
      horizon: '2–3 years',
    },
    {
      id: 'th_googl', symbol: 'GOOGL', status: 'intact', created_at: daysAgo(200),
      raw_reason: 'Market thinks AI kills search. I think search holds and Cloud is underpriced.',
      summary: 'Search holds up against AI chatbots; Cloud is undervalued.',
      assumptions: ['Search revenue keeps growing', 'Cloud operating margin keeps expanding'],
      change_my_mind: ['Search revenue declines year on year', 'Major antitrust remedy forces a breakup of search distribution'],
      horizon: '3 years',
    },
  ],

  // GET /notes?symbol=  — notes belong to a stock (and to its thesis once one exists).
  // anchor: optional { date, price } when the note was pinned to a point on the chart.
  // kind: text | link | screenshot | voice ; stance: strengthens | weakens | neutral
  // intent (optional): buy | sell | fyi — picked when pinning a note on the chart; colours the chart dot and shows as a tag
  notes: [
    { id: 'n_01', thesis_id: 'th_hdfc', created_at: daysAgo(380), kind: 'text', stance: 'strengthens', body: 'Q2 call: management guided deposit growth ahead of loan growth from next year.' },
    { id: 'n_02', thesis_id: 'th_hdfc', created_at: daysAgo(90), kind: 'link', stance: 'strengthens', body: 'Analyst note on CASA ratio stabilising', url: 'https://example.com/hdfc-casa' },
    { id: 'n_03', thesis_id: 'th_hdfc', created_at: daysAgo(20), kind: 'text', stance: 'neutral', body: 'Would add more if it drops 15% from my average.' },

    { id: 'n_04', thesis_id: 'th_titan', created_at: daysAgo(200), kind: 'text', stance: 'strengthens', body: 'Visited 3 Tanishq stores during wedding season. Very busy, lots of first-time gold buyers.' },
    { id: 'n_05', thesis_id: 'th_titan', created_at: daysAgo(60), kind: 'screenshot', stance: 'weakens', body: 'Gold at record high, jewellery volumes down per industry data.' },
    { id: 'n_06', thesis_id: 'th_titan', created_at: daysAgo(12), intent: 'fyi', kind: 'voice', stance: 'neutral', body: 'Check again after Q3 results. If jewellery growth is under 10% I’ll rethink.' },

    // written on days with trades -> shown with a Bought / Sold tag
    { id: 'n_16', thesis_id: 'th_dmart', created_at: daysAgo(75), intent: 'buy', kind: 'text', stance: 'strengthens', body: 'Started a position after the post-results dip. Monthly-basket thesis still intact.' },
    { id: 'n_17', thesis_id: 'th_polycab', created_at: daysAgo(60), intent: 'sell', kind: 'text', stance: 'neutral', body: 'Trimmed after the run-up. Position had grown too big for my comfort; thesis unchanged.' },
    { id: 'n_18', thesis_id: 'th_polycab', created_at: daysAgo(130), intent: 'buy', kind: 'text', stance: 'strengthens', body: 'Bought in two lots today. Wires & cables order books look full.' },
    { id: 'n_19', thesis_id: 'th_hdfc', created_at: daysAgo(5), intent: 'buy', kind: 'text', stance: 'strengthens', body: 'Added 10 more on the dip. Deposit growth numbers out this week look better than feared.' },
    { id: 'n_20', thesis_id: 'th_asian', created_at: daysAgo(2), intent: 'sell', kind: 'text', stance: 'weakens', body: 'Sold half after it broke ₹2,450. New entrant is clearly winning dealers; keeping the rest until Q3 results.' },
    { id: 'n_07', thesis_id: 'th_polycab', created_at: daysAgo(100), kind: 'link', stance: 'strengthens', body: 'Budget: capex allocation up 11%', url: 'https://example.com/budget-capex' },

    { id: 'n_08', thesis_id: 'th_asian', created_at: daysAgo(160), kind: 'text', stance: 'weakens', body: 'New entrant offering dealers 2x margins in my city. Two local dealers switched.' },
    { id: 'n_09', thesis_id: 'th_asian', created_at: daysAgo(40), kind: 'link', stance: 'weakens', body: 'Q2: volume growth flat, gross margin compressed', url: 'https://example.com/asianpaint-q2' },

    { id: 'n_11', thesis_id: 'th_msft', created_at: daysAgo(150), intent: 'buy', kind: 'text', stance: 'strengthens', body: 'Azure grew 33% last quarter. Bought 2 more on INDmoney.' },
    { id: 'n_12', thesis_id: 'th_msft', created_at: daysAgo(45), kind: 'link', stance: 'weakens', body: 'Capex guidance raised again; FCF flat', url: 'https://example.com/msft-capex' },
    { id: 'n_13', thesis_id: 'th_nvda', created_at: daysAgo(120), intent: 'fyi', kind: 'text', stance: 'neutral', body: 'Would trim if it falls 25% from my average — means the AI trade has turned.' },
    { id: 'n_14', thesis_id: 'th_googl', created_at: daysAgo(60), kind: 'text', stance: 'strengthens', body: 'Search ad revenue +11%. AI Overviews not hurting clicks yet. Check again at next earnings.' },
    // A note on a watchlist stock (no thesis yet), pinned to a point on the chart
    { id: 'n_15', thesis_id: null, symbol: 'INFY', created_at: daysAgo(12), intent: 'fyi', kind: 'text', stance: 'neutral', body: 'Interesting near ₹1,500. Want to see if deal wins pick up before buying.', anchor: { date: daysAgo(12).slice(0, 10), price: 1548 } },
    { id: 'n_10', thesis_id: 'th_dmart', created_at: daysAgo(30), kind: 'text', stance: 'neutral', body: 'Review in 6 months whether quick commerce is eating into monthly shopping.' },
  ],

  // GET /triggers
  // type:   price | pct_move | target | time | event
  // runs_on: kite_alert (price/pct_move/target via Kite Alerts API) | scheduler (time) | event_feed (event)
  // status: proposed | active | fired | dismissed
  triggers: [
    { id: 't_01', thesis_id: 'th_hdfc', symbol: 'HDFCBANK', type: 'pct_move', runs_on: 'kite_alert', status: 'active',
      label: 'Falls 15% below my average', params: { direction: 'down', percent: 15, reference: 'average_price', level: 1370.5 },
      origin_note_id: 'n_03', kite_alert_name: 'IB·th_hdfc·t_01', created_at: daysAgo(20) },
    { id: 't_02', thesis_id: 'th_hdfc', symbol: 'HDFCBANK', type: 'event', runs_on: 'event_feed', status: 'active',
      label: 'Q3 results announced', params: { event: 'results', expected_on: daysAhead(36) },
      origin_note_id: null, created_at: daysAgo(380) },

    { id: 't_03', thesis_id: 'th_titan', symbol: 'TITAN', type: 'event', runs_on: 'event_feed', status: 'fired',
      label: 'Q3 business update released', params: { event: 'business_update', expected_on: daysAgo(1) },
      origin_note_id: 'n_06', created_at: daysAgo(12), fired_at: daysAgo(1) },
    { id: 't_04', thesis_id: 'th_titan', symbol: 'TITAN', type: 'target', runs_on: 'kite_alert', status: 'active',
      label: 'Reaches my target of ₹4,500', params: { direction: 'up', level: 4500 },
      origin_note_id: null, kite_alert_name: 'IB·th_titan·t_04', created_at: daysAgo(220) },

    { id: 't_05', thesis_id: 'th_polycab', symbol: 'POLYCAB', type: 'time', runs_on: 'scheduler', status: 'active',
      label: 'Review after Union Budget', params: { review_on: daysAhead(52) },
      origin_note_id: 'n_07', created_at: daysAgo(100) },

    { id: 't_06', thesis_id: 'th_asian', symbol: 'ASIANPAINT', type: 'price', runs_on: 'kite_alert', status: 'fired',
      label: 'Falls below ₹2,450', params: { direction: 'down', level: 2450 },
      origin_note_id: 'n_09', kite_alert_name: 'IB·th_asian·t_06', created_at: daysAgo(40), fired_at: daysAgo(2) },

    { id: 't_07', thesis_id: 'th_dmart', symbol: 'DMART', type: 'time', runs_on: 'scheduler', status: 'active',
      label: 'Six-month review', params: { review_on: daysAhead(150) },
      origin_note_id: 'n_10', created_at: daysAgo(30) },

    // US triggers: price types run on Investor Buddy's price watch (Kite alerts only cover NSE/BSE)
    { id: 't_10', thesis_id: 'th_msft', symbol: 'MSFT', type: 'time', runs_on: 'scheduler', status: 'fired',
      label: 'Six-month review', params: { review_on: daysAgo(0) }, origin_note_id: null, created_at: daysAgo(180), fired_at: daysAgo(0) },
    { id: 't_11', thesis_id: 'th_msft', symbol: 'MSFT', type: 'target', runs_on: 'price_watch', status: 'active',
      label: 'Reaches my target of $550', params: { direction: 'up', level: 550 }, origin_note_id: null, created_at: daysAgo(300) },
    { id: 't_12', thesis_id: 'th_nvda', symbol: 'NVDA', type: 'pct_move', runs_on: 'price_watch', status: 'active',
      label: 'Falls 25% below my average', params: { direction: 'down', percent: 25, reference: 'average_price', level: 91.1 }, origin_note_id: 'n_13', created_at: daysAgo(120) },
    { id: 't_13', thesis_id: 'th_googl', symbol: 'GOOGL', type: 'event', runs_on: 'event_feed', status: 'active',
      label: 'Q4 earnings released', params: { event: 'results', expected_on: daysAhead(47) }, origin_note_id: 'n_14', created_at: daysAgo(60) },

    // AI proposals waiting for confirmation (nothing is set until the user confirms)
    { id: 't_08', thesis_id: 'th_dmart', symbol: 'DMART', type: 'event', runs_on: 'event_feed', status: 'proposed',
      label: 'Q3 results announced', params: { event: 'results', expected_on: daysAhead(30) },
      origin_note_id: 'n_10', ai_reason: 'Your thesis depends on same-store sales growth, which is reported with results.', created_at: daysAgo(30) },
    { id: 't_09', thesis_id: 'th_asian', symbol: 'ASIANPAINT', type: 'event', runs_on: 'event_feed', status: 'proposed',
      label: 'Q3 results announced', params: { event: 'results', expected_on: daysAhead(40) },
      origin_note_id: 'n_09', ai_reason: 'You said gross margin below 40% for two quarters would change your mind.', created_at: daysAgo(40) },
  ],

  // GET /inbox  (fired triggers awaiting a decision)
  trigger_events: [
    { id: 'te_01', trigger_id: 't_03', thesis_id: 'th_titan', symbol: 'TITAN', fired_at: daysAgo(1), status: 'unreviewed',
      fired_detail: 'Titan released its Q3 business update.' },
    { id: 'te_02', trigger_id: 't_06', thesis_id: 'th_asian', symbol: 'ASIANPAINT', fired_at: daysAgo(2), status: 'unreviewed',
      fired_detail: 'Kite alert: ASIANPAINT traded below ₹2,450.' },
    { id: 'te_03', trigger_id: 't_10', thesis_id: 'th_msft', symbol: 'MSFT', fired_at: daysAgo(0), status: 'unreviewed',
      fired_detail: 'Your six-month review date for MSFT is today.' },
  ],

  // POST /theses/:id/briefs  ->  "what changed since your thesis"
  // MOCK CONTENT: headlines are illustrative placeholders, not real news.
  briefs: {
    th_titan: {
      generated_at: daysAgo(0),
      since: daysAgo(12),
      summary: 'Jewellery growth slowed but stayed above your 10% line. Store openings are on plan. One assumption (gold swings) is under pressure.',
      assumption_checks: [
        { assumption: 'Organised share of jewellery keeps rising', verdict: 'holds' },
        { assumption: 'Store expansion continues at 10%+ a year', verdict: 'holds' },
        { assumption: 'Gold price swings don’t hurt demand for long', verdict: 'at_risk' },
      ],
      items: [
        { headline: '[Sample] Jewellery segment grows 12% YoY in Q3 update', source: 'Company filing', date: daysAgo(1), impact: 'supports' },
        { headline: '[Sample] 18 new stores added in the quarter', source: 'Company filing', date: daysAgo(1), impact: 'supports' },
        { headline: '[Sample] Buyers shift to lighter-weight pieces as gold stays high', source: 'News', date: daysAgo(4), impact: 'challenges' },
      ],
    },
    th_asian: {
      generated_at: daysAgo(0),
      since: daysAgo(40),
      summary: 'Two of your change-my-mind conditions are close to being met. Competitive pressure appears to be continuing.',
      assumption_checks: [
        { assumption: 'Market share stays above 50%', verdict: 'at_risk' },
        { assumption: 'New entrants can’t match dealer reach within 3 years', verdict: 'broken' },
      ],
      items: [
        { headline: '[Sample] New entrant claims 50,000 dealer touchpoints', source: 'News', date: daysAgo(10), impact: 'challenges' },
        { headline: '[Sample] Price cuts in economy emulsions segment', source: 'News', date: daysAgo(6), impact: 'challenges' },
        { headline: '[Sample] Management reiterates focus on premium segment', source: 'Interview', date: daysAgo(3), impact: 'neutral' },
      ],
    },
  },

  // GET /theses/:id/decisions
  decisions: [
    { id: 'd_01', thesis_id: 'th_hdfc', trigger_event_id: null, decision: 'hold', comment: 'Q1 numbers in line. Holding.', created_at: daysAgo(200) },
    { id: 'd_02', thesis_id: 'th_asian', trigger_event_id: null, decision: 'revise', comment: 'Lowered horizon from 5 to 3 years after competitor launch.', created_at: daysAgo(150) },
  ],

  // GET /integrations
  integrations: {
    data_feed: { provider: 'Licensed feed (TBD)', status: 'ok', covers: ['results & earnings dates (India + US)', 'corporate actions', 'news'] },
  },
};
