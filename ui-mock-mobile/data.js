// Mock data for the Investor Buddy UI.
// Each top-level key is shaped like a response the backend would return, so the
// shapes here double as a first draft of the API contract. Field names follow
// snake_case to match Kite Connect conventions.
//
// Ownership (from the v1 plan):
//   Kite owns:    account, holdings, prices, orders, price alerts (Alerts API)
//   Investor Buddy owns: theses, notes, non-price triggers, briefs, decisions

const TODAY = new Date('2026-12-11T10:30:00+05:30');
const daysAgo = (n) => new Date(TODAY.getTime() - n * 86400000).toISOString();
const daysAhead = (n) => new Date(TODAY.getTime() + n * 86400000).toISOString();

window.MOCK = {
  // GET /me
  user: {
    id: 'usr_01',
    name: 'Varun',
    kite_user_id: 'AB1234',
    broker: 'zerodha',
    kite_session_expires_at: '2026-12-12T06:00:00+05:30', // Kite sessions end at 6 AM next day
    last_synced_at: daysAgo(0),
  },

  // GET /holdings  (synced from Kite Connect /portfolio/holdings; no live prices shown)
  holdings: [
    { symbol: 'HDFCBANK', exchange: 'NSE', quantity: 40, average_price: 1612.4, first_bought_on: daysAgo(410), thesis_id: 'th_hdfc' },
    { symbol: 'TITAN', exchange: 'NSE', quantity: 15, average_price: 3280.0, first_bought_on: daysAgo(220), thesis_id: 'th_titan' },
    { symbol: 'POLYCAB', exchange: 'NSE', quantity: 8, average_price: 5925.5, first_bought_on: daysAgo(130), thesis_id: 'th_polycab' },
    { symbol: 'ASIANPAINT', exchange: 'NSE', quantity: 12, average_price: 2890.0, first_bought_on: daysAgo(300), thesis_id: 'th_asian' },
    { symbol: 'DMART', exchange: 'NSE', quantity: 10, average_price: 3995.0, first_bought_on: daysAgo(75), thesis_id: 'th_dmart' },
    { symbol: 'TRENT', exchange: 'NSE', quantity: 6, average_price: 6840.0, first_bought_on: daysAgo(1), thesis_id: null },
  ],

  // GET /sync/events?status=pending
  // Produced when a sync compares holdings and finds a new buy or sell.
  sync_events: [
    { id: 'se_01', type: 'BUY', symbol: 'TRENT', exchange: 'NSE', quantity: 6, price: 6840.0, detected_at: daysAgo(0), status: 'pending' },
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
  ],

  // GET /theses/:id/notes
  // kind: text | link | screenshot | voice ; stance: strengthens | weakens | neutral
  notes: [
    { id: 'n_01', thesis_id: 'th_hdfc', created_at: daysAgo(380), kind: 'text', stance: 'strengthens', body: 'Q2 call: management guided deposit growth ahead of loan growth from next year.' },
    { id: 'n_02', thesis_id: 'th_hdfc', created_at: daysAgo(90), kind: 'link', stance: 'strengthens', body: 'Analyst note on CASA ratio stabilising', url: 'https://example.com/hdfc-casa' },
    { id: 'n_03', thesis_id: 'th_hdfc', created_at: daysAgo(20), kind: 'text', stance: 'neutral', body: 'Would add more if it drops 15% from my average.' },

    { id: 'n_04', thesis_id: 'th_titan', created_at: daysAgo(200), kind: 'text', stance: 'strengthens', body: 'Visited 3 Tanishq stores during wedding season. Very busy, lots of first-time gold buyers.' },
    { id: 'n_05', thesis_id: 'th_titan', created_at: daysAgo(60), kind: 'screenshot', stance: 'weakens', body: 'Gold at record high, jewellery volumes down per industry data.' },
    { id: 'n_06', thesis_id: 'th_titan', created_at: daysAgo(12), kind: 'voice', stance: 'neutral', body: 'Check again after Q3 results. If jewellery growth is under 10% I’ll rethink.' },

    { id: 'n_07', thesis_id: 'th_polycab', created_at: daysAgo(100), kind: 'link', stance: 'strengthens', body: 'Budget: capex allocation up 11%', url: 'https://example.com/budget-capex' },

    { id: 'n_08', thesis_id: 'th_asian', created_at: daysAgo(160), kind: 'text', stance: 'weakens', body: 'New entrant offering dealers 2x margins in my city. Two local dealers switched.' },
    { id: 'n_09', thesis_id: 'th_asian', created_at: daysAgo(40), kind: 'link', stance: 'weakens', body: 'Q2: volume growth flat, gross margin compressed', url: 'https://example.com/asianpaint-q2' },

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
    kite: { connected: true, alerts_api: true, active_alerts: 3 },
    data_feed: { provider: 'Licensed feed (TBD)', status: 'ok', covers: ['results dates', 'corporate actions', 'news'] },
  },
};
