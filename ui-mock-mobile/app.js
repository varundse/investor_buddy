// Investor Buddy — clickable UI mock. Plain JS, hash routing, in-memory state.
// Every mutation below is annotated with the backend call it stands in for.

const App = (() => {
  let db = structuredClone(window.MOCK);
  const NOW = new Date('2026-12-11T10:30:00+05:30');
  const ui = { stockTab: 'thesis', triggerFilter: 'proposed', capture: null, note: null, newTrigger: null, review: {}, briefLoading: false };
  let seq = 100;
  const id = (p) => `${p}_${++seq}`;

  // ---------- helpers ----------
  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr = (n) => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  const rel = (iso) => {
    const d = Math.round((new Date(iso) - NOW) / 86400000);
    if (d === 0) return 'today';
    if (d === -1) return 'yesterday';
    if (d === 1) return 'tomorrow';
    if (d < 0) return -d < 60 ? `${-d} days ago` : fmtDate(iso);
    return d < 60 ? `in ${d} days` : fmtDate(iso);
  };
  const inDays = (n) => new Date(NOW.getTime() + n * 86400000).toISOString();

  const holding = (sym) => db.holdings.find((h) => h.symbol === sym);
  const thesisBySym = (sym) => db.theses.find((t) => t.symbol === sym);
  const thesisById = (tid) => db.theses.find((t) => t.id === tid);
  const notesOf = (tid) => db.notes.filter((n) => n.thesis_id === tid).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const triggersOf = (tid) => db.triggers.filter((t) => t.thesis_id === tid);
  const unreviewed = () => db.trigger_events.filter((e) => e.status === 'unreviewed');
  const pendingSync = () => db.sync_events.filter((e) => e.status === 'pending');

  const STATUS_LABEL = { intact: 'Thesis intact', review: 'Needs review', weakening: 'Weakening', closed: 'Closed' };
  const TYPE_ICON = { price: '₹', pct_move: '%', target: '🎯', time: '🗓', event: '📣' };
  const TYPE_LABEL = { price: 'Price level', pct_move: '% move', target: 'Target', time: 'Review date', event: 'Event' };
  const RUNS_ON = {
    kite_alert: '<span class="pill kite">Kite alert</span>',
    scheduler: '<span class="pill app">Investor Buddy scheduler</span>',
    event_feed: '<span class="pill app">Event feed</span>',
  };
  const KIND_ICON = { text: '✎', link: '🔗', screenshot: '🖼', voice: '🎙' };
  const DECISION_LABEL = { hold: 'Hold', revise: 'Revise thesis', plan_to_sell: 'Plan to sell', snooze: 'Snooze' };
  const runsOnFor = (type) => (['price', 'pct_move', 'target'].includes(type) ? 'kite_alert' : type === 'time' ? 'scheduler' : 'event_feed');

  function toast(msg) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = msg;
    document.querySelector('.phone').appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }
  function sheet(html) { $('#overlay').innerHTML = `<div class="sheet-bg" onclick="if(event.target===this)App.closeSheet()"><div class="sheet"><div class="grab"></div>${html}</div></div>`; }
  function closeSheet() { $('#overlay').innerHTML = ''; }
  const go = (hash) => { location.hash = hash; };

  // ---------- shared pieces ----------
  const topbar = (title, { back, sub, right, small } = {}) => `
    <div class="topbar"><div class="row">
      ${back ? `<button class="back" onclick="${back === true ? 'history.back()' : `App.go('${back}')`}">‹</button>` : ''}
      <h1 class="${small ? 'small' : ''}">${title}</h1>${right || ''}
    </div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;

  const triggerRow = (t, { showSymbol = false, actions = true } = {}) => {
    const when = t.params.review_on ? `Review ${rel(t.params.review_on)}`
      : t.params.expected_on ? `Expected ${rel(t.params.expected_on)}`
      : t.params.level ? `Level ${inr(t.params.level)}` : '';
    const proposed = t.status === 'proposed';
    return `<div class="card ${proposed ? 'ai' : ''}">
      <div class="trigger">
        <div class="tic">${TYPE_ICON[t.type]}</div>
        <div class="grow">
          ${proposed ? '<div class="ai-tag">✦ AI PROPOSED</div>' : ''}
          <div class="row between"><b style="font-size:15px">${showSymbol ? `${t.symbol} · ` : ''}${esc(t.label)}</b></div>
          <div class="meta" style="margin-top:3px">${TYPE_LABEL[t.type]}${when ? ' · ' + when : ''}</div>
          <div class="row wrap" style="margin-top:6px">${RUNS_ON[t.runs_on]} <span class="pill ${t.status}">${t.status}</span></div>
          ${t.ai_reason ? `<p style="margin-top:8px;font-size:13px">${esc(t.ai_reason)}</p>` : ''}
          ${t.origin_note_id ? `<div class="meta" style="margin-top:6px">From your note: “${esc((db.notes.find((n) => n.id === t.origin_note_id) || {}).body || '').slice(0, 70)}…”</div>` : ''}
          ${t.kite_alert_name && t.status === 'active' ? `<div class="meta" style="margin-top:4px">Kite alert name: <code>${t.kite_alert_name}</code></div>` : ''}
          ${actions && proposed ? `<div class="btnrow" style="margin-top:10px">
              <button class="btn small primary" onclick="App.confirmTrigger('${t.id}')">Confirm</button>
              <button class="btn small secondary" onclick="App.dismissTrigger('${t.id}')">Dismiss</button></div>` : ''}
          ${actions && t.status === 'active' ? `<button class="btn ghost small" style="padding-left:0" onclick="App.dismissTrigger('${t.id}')">Turn off</button>` : ''}
        </div>
      </div></div>`;
  };

  const tabbar = (active) => {
    const n = unreviewed().length;
    const tab = (key, ic, label, badge) => `<a href="#/${key}" class="${active === key ? 'on' : ''}"><span class="ic">${ic}</span>${label}${badge ? `<span class="badge">${badge}</span>` : ''}</a>`;
    const proposed = db.triggers.filter((t) => t.status === 'proposed').length;
    return tab('home', '▤', 'Portfolio') + tab('triggers', '⚑', 'Triggers', proposed) + tab('inbox', '✉', 'Inbox', n) + tab('account', '◉', 'Account');
  };

  // ---------- screens ----------
  const screens = {};

  screens.login = () => `
    <div class="login">
      <div>
        <div class="logo">IB</div>
        <h1>Remember why you bought.</h1>
        <p>Investor Buddy keeps the reason behind every stock you own, and tells you when that reason breaks.</p>
        <div class="feat">
          <div><span>✎</span><span>Write the why when you buy</span></div>
          <div><span>⚑</span><span>Triggers built from your own words</span></div>
          <div><span>↺</span><span>Your thesis comes back when a trigger fires</span></div>
        </div>
      </div>
      <div>
        <button class="btn kite block" onclick="App.login()">Sign in with Zerodha Kite</button>
        <div class="notice">Investor Buddy reads your holdings and creates alerts through Kite Connect. It never places orders and never recommends stocks.</div>
      </div>
    </div>`;

  screens.home = () => {
    const sync = pendingSync();
    const inbox = unreviewed();
    const active = db.triggers.filter((t) => t.status === 'active').length;
    const cards = db.holdings.map((h) => {
      const th = h.thesis_id && thesisById(h.thesis_id);
      if (!th) {
        return `<div class="card tap" onclick="App.go('#/capture/${(sync.find((s) => s.symbol === h.symbol) || {}).id || ''}')">
          <div class="row between"><h3>${h.symbol}</h3><span class="pill proposed">No thesis yet</span></div>
          <div class="meta" style="margin-top:4px">${h.quantity} shares · avg ${inr(h.average_price)} · bought ${rel(h.first_bought_on)}</div>
          <p>Tap to write why you bought it.</p></div>`;
      }
      const next = triggersOf(th.id).filter((t) => t.status === 'active')
        .map((t) => ({ t, at: t.params.review_on || t.params.expected_on }))
        .filter((x) => x.at).sort((a, b) => a.at.localeCompare(b.at))[0];
      return `<div class="card tap" onclick="App.openStock('${h.symbol}')">
        <div class="row between"><h3>${h.symbol}</h3><span class="pill ${th.status}">${STATUS_LABEL[th.status]}</span></div>
        <div class="meta" style="margin-top:4px">${h.quantity} shares · avg ${inr(h.average_price)} · held since ${fmtDate(h.first_bought_on)}</div>
        <p>${esc(th.summary)}</p>
        <div class="meta" style="margin-top:8px">⚑ ${triggersOf(th.id).filter((t) => t.status === 'active').length} active${next ? ` · Next: ${esc(next.t.label)} ${rel(next.at)}` : ''}</div>
      </div>`;
    }).join('');

    return topbar('Portfolio', {
      sub: `Synced from Kite ${rel(db.user.last_synced_at)} · session until 6:00 AM`,
      right: `<button class="iconbtn" onclick="App.syncNow()">↻ Sync</button>`,
    }) + `<div class="pad">
      ${sync.map((s) => `<div class="banner brand" onclick="App.go('#/capture/${s.id}')">
        <div class="ic">✎</div><div class="grow"><b>New ${s.type === 'BUY' ? 'buy' : 'sell'}: ${s.symbol}</b>
        <span>${s.quantity} shares at ${inr(s.price)}. Why did you ${s.type === 'BUY' ? 'buy' : 'sell'}?</span></div><div>›</div></div>`).join('')}
      ${inbox.length ? `<div class="banner amber" onclick="App.go('#/inbox')"><div class="ic">⚑</div><div class="grow">
        <b>${inbox.length} trigger${inbox.length > 1 ? 's' : ''} fired</b><span>${inbox.map((e) => e.symbol).join(', ')}: review against your thesis</span></div><div>›</div></div>` : ''}
      <div class="row" style="gap:8px;margin:6px 0 4px">
        <div class="stat"><b>${db.holdings.length}</b><span>Holdings</span></div>
        <div class="stat"><b>${active}</b><span>Active triggers</span></div>
        <div class="stat"><b>${db.theses.filter((t) => t.status !== 'intact').length}</b><span>Need attention</span></div>
      </div>
      <div class="section-title">Your holdings</div>
      ${cards}
      <div class="notice">Live prices and charts are in Kite. Open any stock to jump there.</div>
    </div>`;
  };

  // ----- capture the why (new buy/sell found on sync) -----
  const EXAMPLE_WHY = 'Zudio is opening stores fast in tier-2 cities and every store is profitable early. Would rethink if store additions slow down or margins drop below 15%.';
  screens.capture = (seId) => {
    const se = db.sync_events.find((s) => s.id === seId);
    if (!se) return topbar('Capture the why', { back: '#/home' }) + `<div class="empty"><div class="big">✓</div>No pending trades to explain.</div>`;
    if (!ui.capture || ui.capture.seId !== seId) ui.capture = { seId, step: 1, text: '', recording: false, draft: null, proposals: [] };
    const c = ui.capture;
    const head = topbar(`${se.type === 'BUY' ? 'Bought' : 'Sold'} ${se.symbol}`, { back: '#/home', small: true, sub: `${se.quantity} shares at ${inr(se.price)} · found in today’s Kite sync · step ${c.step} of 3` });

    if (c.step === 1) {
      return head + `<div class="pad">
        <div class="card"><h3>Why did you ${se.type === 'BUY' ? 'buy' : 'sell'} ${se.symbol}?</h3>
          <p>One line is enough. You can also record a voice note. AI will turn it into a thesis you can edit.</p></div>
        <textarea id="why" placeholder="e.g. Store expansion in smaller cities, strong unit economics…" oninput="App.setCaptureText(this.value)">${esc(c.text)}</textarea>
        <div class="row between" style="margin:12px 0 18px">
          <button class="btn ghost small" onclick="App.useExample()">Use example text</button>
          <div class="row"><span class="meta">${c.recording ? 'Listening…' : 'Voice note'}</span>
          <button class="mic ${c.recording ? 'rec' : ''}" onclick="App.recordVoice()">🎙</button></div>
        </div>
        <button class="btn primary block" ${c.text.trim() ? '' : 'disabled'} onclick="App.draftThesis()">Draft my thesis ✦</button>
        <button class="btn ghost block" style="margin-top:6px" onclick="App.skipCapture()">Remind me later</button>
      </div>`;
    }
    if (c.step === 2) {
      const d = c.draft;
      return head + `<div class="pad">
        <div class="card ai"><div class="ai-tag">✦ AI DRAFT · EDIT ANYTHING</div>
          <p style="color:var(--ink)">Built from your words: “${esc(c.text)}”</p></div>
        <label class="lbl">Thesis in one line</label>
        <textarea style="min-height:60px" oninput="App.editDraft('summary', this.value)">${esc(d.summary)}</textarea>
        <label class="lbl">What has to stay true (one per line)</label>
        <textarea oninput="App.editDraft('assumptions', this.value)">${esc(d.assumptions.join('\n'))}</textarea>
        <label class="lbl">What would change my mind (one per line)</label>
        <textarea oninput="App.editDraft('change_my_mind', this.value)">${esc(d.change_my_mind.join('\n'))}</textarea>
        <label class="lbl">Holding horizon</label>
        <div class="seg">${['6–12 months', '1–2 years', '3–5 years', '5+ years'].map((h) => `<button class="${d.horizon === h ? 'on' : ''}" onclick="App.editDraft('horizon','${h}');App.render()">${h}</button>`).join('')}</div>
        <div class="btnrow" style="margin-top:20px">
          <button class="btn secondary" onclick="App.captureStep(1)">Back</button>
          <button class="btn primary" onclick="App.captureStep(3)">Next: triggers</button></div>
      </div>`;
    }
    return head + `<div class="pad">
      <div class="card ai"><div class="ai-tag">✦ SUGGESTED TRIGGERS</div>
        <p style="color:var(--ink)">From your thesis. Nothing is set until you turn it on. Triggers only notify you; they never trade.</p></div>
      ${c.proposals.map((p, i) => `<div class="card"><div class="trigger"><div class="tic">${TYPE_ICON[p.type]}</div>
        <div class="grow"><b style="font-size:15px">${esc(p.label)}</b>
          <div class="meta" style="margin-top:3px">${TYPE_LABEL[p.type]} · ${esc(p.why)}</div>
          <div style="margin-top:6px">${RUNS_ON[runsOnFor(p.type)]}</div></div>
        <input type="checkbox" style="width:22px;height:22px" ${p.on ? 'checked' : ''} onchange="App.toggleProposal(${i})"></div></div>`).join('')}
      <div class="btnrow" style="margin-top:14px">
        <button class="btn secondary" onclick="App.captureStep(2)">Back</button>
        <button class="btn primary" onclick="App.saveCapture()">Save thesis</button></div>
    </div>`;
  };

  // ----- stock record -----
  screens.stock = (sym) => {
    const h = holding(sym);
    const th = thesisBySym(sym);
    if (!h || !th) return topbar(sym, { back: '#/home' }) + `<div class="empty">No thesis for ${esc(sym)} yet.</div>`;
    const notes = notesOf(th.id);
    const trigs = triggersOf(th.id).filter((t) => t.status !== 'dismissed');
    const tabs = [['thesis', 'Thesis'], ['notes', `Notes (${notes.length})`], ['triggers', `Triggers (${trigs.length})`], ['history', 'History']];
    let body = '';

    if (ui.stockTab === 'thesis') {
      body = `
        <div class="card"><div class="row between"><span class="meta">Thesis · ${th.horizon}</span><span class="pill ${th.status}">${STATUS_LABEL[th.status]}</span></div>
          <h3 style="margin-top:8px;line-height:1.35">${esc(th.summary)}</h3>
          <p style="font-style:italic">“${esc(th.raw_reason)}”</p>
          <div class="meta" style="margin-top:8px">Written ${fmtDate(th.created_at)}</div></div>
        <div class="card"><h3>What has to stay true</h3><ul class="clean">${th.assumptions.map((a) => `<li><span>✓</span><span class="grow">${esc(a)}</span></li>`).join('')}</ul></div>
        <div class="card"><h3>What would change my mind</h3><ul class="clean">${th.change_my_mind.map((a) => `<li><span>✕</span><span class="grow">${esc(a)}</span></li>`).join('')}</ul></div>
        <div class="btnrow"><button class="btn secondary" onclick="App.reviseThesis('${sym}')">Revise thesis</button>
          <button class="btn secondary" onclick="App.go('#/brief/${sym}')">What changed? ✦</button></div>`;
    } else if (ui.stockTab === 'notes') {
      body = `<button class="btn primary block" style="margin-bottom:14px" onclick="App.go('#/note/${sym}')">+ Add a note</button>` +
        (notes.length ? `<div class="timeline">${notes.map((n) => `<div class="tl-item ${n.stance}"><div class="card">
          <div class="row between"><span class="meta">${KIND_ICON[n.kind]} ${n.kind} · ${rel(n.created_at)}</span><span class="pill ${n.stance}">${n.stance}</span></div>
          <p style="color:var(--ink)">${esc(n.body)}</p>${n.url ? `<div class="meta" style="margin-top:6px">${esc(n.url)}</div>` : ''}
          ${n.kind === 'screenshot' ? '<div style="margin-top:8px;height:70px;border-radius:8px;background:repeating-linear-gradient(45deg,#eceef1,#eceef1 8px,#f6f7f9 8px,#f6f7f9 16px);display:grid;place-items:center" class="meta">screenshot</div>' : ''}
        </div></div>`).join('')}</div>` : '<div class="empty">No notes yet.</div>');
    } else if (ui.stockTab === 'triggers') {
      const order = { proposed: 0, fired: 1, active: 2 };
      body = `<button class="btn primary block" style="margin-bottom:14px" onclick="App.go('#/new-trigger/${sym}')">+ New trigger</button>` +
        trigs.sort((a, b) => order[a.status] - order[b.status]).map((t) => triggerRow(t)).join('');
    } else {
      const items = [
        ...db.decisions.filter((d) => d.thesis_id === th.id).map((d) => ({ at: d.created_at, cls: 'decision', html: `<b>Decision: ${DECISION_LABEL[d.decision]}</b><p>${esc(d.comment || '')}</p>` })),
        ...db.trigger_events.filter((e) => e.thesis_id === th.id).map((e) => ({ at: e.fired_at, cls: 'weakens', html: `<b>Trigger fired</b><p>${esc(e.fired_detail)}</p>` })),
        { at: th.created_at, cls: 'strengthens', html: `<b>Thesis written</b><p>${esc(th.summary)}</p>` },
      ].sort((a, b) => b.at.localeCompare(a.at));
      body = `<div class="timeline">${items.map((i) => `<div class="tl-item ${i.cls}"><div class="card"><div class="meta">${fmtDate(i.at)}</div>${i.html}</div></div>`).join('')}</div>`;
    }

    return topbar(sym, {
      back: '#/home',
      sub: `${h.exchange} · ${h.quantity} shares · avg ${inr(h.average_price)} · held since ${fmtDate(h.first_bought_on)}`,
      right: `<button class="btn small kite" onclick="App.openKite('${sym}')">Open in Kite ↗</button>`,
    }) + `<div class="tabs">${tabs.map(([k, l]) => `<button class="${ui.stockTab === k ? 'on' : ''}" onclick="App.stockTab('${k}')">${l}</button>`).join('')}</div>
      <div class="pad">${body}</div>`;
  };

  // ----- add note -----
  screens.note = (sym) => {
    const th = thesisBySym(sym);
    if (!th) return topbar('Add note', { back: '#/home' }) + '<div class="empty">No thesis.</div>';
    if (!ui.note || ui.note.sym !== sym) ui.note = { sym, kind: 'text', stance: 'neutral', body: '', url: '' };
    const n = ui.note;
    return topbar(`Note on ${sym}`, { back: `#/stock/${sym}`, small: true, sub: `Thesis: ${esc(th.summary)}` }) + `<div class="pad">
      <label class="lbl" style="margin-top:0">Type</label>
      <div class="seg">${Object.keys(KIND_ICON).map((k) => `<button class="${n.kind === k ? 'on' : ''}" onclick="App.noteField('kind','${k}')">${KIND_ICON[k]} ${k}</button>`).join('')}</div>
      ${n.kind === 'link' ? `<label class="lbl">Link</label><input type="text" placeholder="https://" value="${esc(n.url)}" oninput="App.noteField('url',this.value,true)">` : ''}
      ${n.kind === 'screenshot' ? `<label class="lbl">Screenshot</label><div class="card" style="text-align:center;color:var(--ink-3)">🖼 Tap to choose from Photos (mock)</div>` : ''}
      ${n.kind === 'voice' ? `<label class="lbl">Voice note</label><div class="card row"><button class="mic" onclick="App.noteField('body','Check again after Q3 results. If growth is under 10% I will rethink.')">🎙</button><span class="meta">Tap to record. The transcript appears below.</span></div>` : ''}
      <label class="lbl">${n.kind === 'text' ? 'Your note' : 'What’s noteworthy?'}</label>
      <textarea placeholder="e.g. Would add more if it falls 15%. Check again after Q3 results." oninput="App.noteField('body',this.value,true)">${esc(n.body)}</textarea>
      <label class="lbl">How does this affect your thesis?</label>
      <div class="seg">${['strengthens', 'neutral', 'weakens'].map((s) => `<button class="${n.stance === s ? 'on' : ''}" onclick="App.noteField('stance','${s}')">${s}</button>`).join('')}</div>
      <div class="meta" style="margin:12px 2px">✦ AI will suggest a trigger if your note mentions a price, a % move, results or a review date.</div>
      <button class="btn primary block" onclick="App.saveNote()">Save note</button>
    </div>`;
  };

  // ----- new trigger (manual) -----
  screens['new-trigger'] = (sym) => {
    const th = thesisBySym(sym);
    if (!th) return topbar('New trigger', { back: '#/home' }) + '<div class="empty">No thesis.</div>';
    if (!ui.newTrigger || ui.newTrigger.sym !== sym) ui.newTrigger = { sym, type: 'pct_move', direction: 'down', percent: 15, level: '', days: 90, event: 'results' };
    const t = ui.newTrigger;
    const h = holding(sym);
    let fields = '';
    if (t.type === 'pct_move') {
      fields = `<label class="lbl">Notify me when it moves</label>
        <div class="seg">${['down', 'up'].map((d) => `<button class="${t.direction === d ? 'on' : ''}" onclick="App.ntField('direction','${d}')">${d === 'down' ? '▼ Down' : '▲ Up'}</button>`).join('')}</div>
        <label class="lbl">By % from my average (${inr(h.average_price)})</label>
        <input type="number" value="${t.percent}" oninput="App.ntField('percent',this.value,true)">
        <div class="meta" style="margin-top:6px">Alert level ≈ ${inr(h.average_price * (1 + (t.direction === 'down' ? -1 : 1) * (t.percent || 0) / 100))}</div>`;
    } else if (t.type === 'price' || t.type === 'target') {
      fields = `${t.type === 'price' ? `<label class="lbl">Direction</label><div class="seg">${['down', 'up'].map((d) => `<button class="${t.direction === d ? 'on' : ''}" onclick="App.ntField('direction','${d}')">${d === 'down' ? 'Falls below' : 'Rises above'}</button>`).join('')}</div>` : ''}
        <label class="lbl">${t.type === 'target' ? 'My target price (₹)' : 'Price (₹)'}</label>
        <input type="number" placeholder="e.g. 4500" value="${t.level}" oninput="App.ntField('level',this.value,true)">`;
    } else if (t.type === 'time') {
      fields = `<label class="lbl">Remind me to review in</label>
        <div class="seg">${[30, 90, 180, 365].map((d) => `<button class="${+t.days === d ? 'on' : ''}" onclick="App.ntField('days',${d})">${d < 365 ? Math.round(d / 30) + ' mo' : '1 yr'}</button>`).join('')}</div>
        <div class="meta" style="margin-top:6px">On ${fmtDate(inDays(t.days))}</div>`;
    } else {
      fields = `<label class="lbl">When this happens</label>
        <select onchange="App.ntField('event',this.value)">${[['results', 'Quarterly results announced'], ['business_update', 'Business update released'], ['dividend', 'Dividend / corporate action'], ['agm', 'AGM or analyst meet']].map(([k, l]) => `<option value="${k}" ${t.event === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <div class="meta" style="margin-top:6px">Dates come from the licensed event feed.</div>`;
    }
    return topbar(`New trigger · ${sym}`, { back: `#/stock/${sym}`, small: true }) + `<div class="pad">
      <label class="lbl" style="margin-top:0">Type</label>
      <div class="seg">${Object.keys(TYPE_ICON).map((k) => `<button class="${t.type === k ? 'on' : ''}" onclick="App.ntField('type','${k}')">${TYPE_ICON[k]}</button>`).join('')}</div>
      <div class="meta" style="margin:6px 2px">${TYPE_LABEL[t.type]} · runs on ${RUNS_ON[runsOnFor(t.type)]}</div>
      ${fields}
      <div class="card" style="margin-top:18px"><p style="margin:0">${runsOnFor(t.type) === 'kite_alert'
        ? 'Investor Buddy creates this as an alert in your Kite account. Kite watches the price and notifies you, even when Investor Buddy is closed.'
        : 'Investor Buddy runs this itself and sends a push notification.'} It only notifies you; it never places an order.</p></div>
      <button class="btn primary block" style="margin-top:8px" onclick="App.saveNewTrigger()">Create trigger</button>
    </div>`;
  };

  // ----- what-changed brief -----
  const briefBlock = (b) => `
    <div class="card ai"><div class="ai-tag">✦ WHAT CHANGED SINCE ${fmtDate(b.since).toUpperCase()}</div><p style="color:var(--ink)">${esc(b.summary)}</p>
      <div class="meta" style="margin-top:6px">Generated ${rel(b.generated_at)}</div></div>
    <div class="card"><h3>Your assumptions</h3><ul class="clean">${b.assumption_checks.map((a) => `<li><span class="grow">${esc(a.assumption)}</span><span class="pill ${a.verdict}">${a.verdict.replace('_', ' ')}</span></li>`).join('')}</ul></div>
    <div class="card"><h3>What happened</h3><ul class="clean">${b.items.map((i) => `<li><span class="grow">${esc(i.headline)}<div class="meta">${esc(i.source)} · ${rel(i.date)}</div></span><span class="pill ${i.impact}">${i.impact}</span></li>`).join('')}</ul></div>
    <div class="notice">Summary of public information checked against your own thesis. Not investment advice.</div>`;

  screens.brief = (sym) => {
    const th = thesisBySym(sym);
    if (!th) return topbar('Brief', { back: '#/home' }) + '<div class="empty">No thesis.</div>';
    const b = db.briefs[th.id];
    const head = topbar(`${sym} · What changed`, { back: `#/stock/${sym}`, small: true, sub: `Against: ${esc(th.summary)}` });
    if (ui.briefLoading) return head + `<div class="empty"><div class="big">✦</div>Reading results, filings and news since your thesis…</div>`;
    if (!b) return head + `<div class="pad"><div class="empty"><div class="big">✦</div>Get a short brief on what changed since you wrote your thesis.</div>
      <button class="btn primary block" onclick="App.generateBrief('${sym}')">Generate brief</button></div>`;
    return head + `<div class="pad">${briefBlock(b)}<button class="btn secondary block" onclick="App.generateBrief('${sym}')">Refresh</button></div>`;
  };

  // ----- triggers (all stocks) -----
  screens.triggers = () => {
    const f = ui.triggerFilter;
    const list = db.triggers.filter((t) => t.status === f);
    const count = (s) => db.triggers.filter((t) => t.status === s).length;
    return topbar('Triggers', { sub: 'Price triggers live in Kite. Time and event triggers run in Investor Buddy.' }) + `<div class="pad">
      <div class="seg" style="margin-bottom:14px">${[['proposed', 'Proposed'], ['active', 'Active'], ['fired', 'Fired']].map(([k, l]) => `<button class="${f === k ? 'on' : ''}" onclick="App.filterTriggers('${k}')">${l} (${count(k)})</button>`).join('')}</div>
      ${f === 'proposed' && list.length ? '<div class="meta" style="margin:0 4px 10px">AI proposed these from your notes. Nothing is set until you confirm.</div>' : ''}
      ${list.length ? list.map((t) => triggerRow(t, { showSymbol: true })).join('') : `<div class="empty"><div class="big">⚑</div>No ${f} triggers.</div>`}
    </div>`;
  };

  // ----- inbox -----
  screens.inbox = () => {
    const open = unreviewed();
    const done = db.trigger_events.filter((e) => e.status === 'reviewed');
    const row = (e) => {
      const t = db.triggers.find((x) => x.id === e.trigger_id);
      return `<div class="card tap" onclick="App.go('#/review/${e.id}')"><div class="trigger"><div class="tic">${TYPE_ICON[t.type]}</div>
        <div class="grow"><div class="row between"><b>${e.symbol}</b><span class="meta">${rel(e.fired_at)}</span></div>
        <p style="margin-top:2px">${esc(e.fired_detail)}</p>
        <div class="row" style="margin-top:6px">${RUNS_ON[t.runs_on]}${e.status === 'reviewed' ? ` <span class="pill neutral">${DECISION_LABEL[e.decision]}</span>` : ''}</div></div></div></div>`;
    };
    return topbar('Inbox', { sub: 'Fired triggers waiting for your decision' }) + `<div class="pad">
      ${open.length ? open.map(row).join('') : '<div class="empty"><div class="big">✓</div>All caught up.</div>'}
      ${done.length ? `<div class="section-title">Reviewed</div>${done.map(row).join('')}` : ''}
    </div>`;
  };

  // ----- review card -----
  screens.review = (eid) => {
    const e = db.trigger_events.find((x) => x.id === eid);
    if (!e) return topbar('Review', { back: '#/inbox' }) + '<div class="empty">Not found.</div>';
    const th = thesisById(e.thesis_id);
    const t = db.triggers.find((x) => x.id === e.trigger_id);
    const lastDecision = db.decisions.filter((d) => d.thesis_id === th.id).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    const since = lastDecision ? lastDecision.created_at : th.created_at;
    const notesSince = notesOf(th.id).filter((n) => n.created_at >= since);
    const r = ui.review[eid] || (ui.review[eid] = { decision: null, comment: '', snooze: 30 });
    const b = db.briefs[th.id];
    const reviewed = e.status === 'reviewed';

    return topbar(`Review ${e.symbol}`, { back: '#/inbox', small: true, sub: `Trigger fired ${rel(e.fired_at)}` }) + `<div class="pad">
      <div class="banner amber" style="cursor:default"><div class="ic">${TYPE_ICON[t.type]}</div><div class="grow"><b>${esc(t.label)}</b><span>${esc(e.fired_detail)}</span></div></div>

      <div class="section-title">Why you bought</div>
      <div class="card"><h3 style="line-height:1.35">${esc(th.summary)}</h3><p style="font-style:italic">“${esc(th.raw_reason)}”</p>
        <div class="meta" style="margin-top:6px">Written ${fmtDate(th.created_at)} · ${th.horizon}</div></div>
      <div class="card"><h3>You said this would change your mind</h3><ul class="clean">${th.change_my_mind.map((a) => `<li><span>✕</span><span class="grow">${esc(a)}</span></li>`).join('')}</ul></div>

      <div class="section-title">Your notes since ${lastDecision ? 'your last decision' : 'then'} (${notesSince.length})</div>
      ${notesSince.length ? notesSince.map((n) => `<div class="card"><div class="row between"><span class="meta">${KIND_ICON[n.kind]} ${rel(n.created_at)}</span><span class="pill ${n.stance}">${n.stance}</span></div><p style="color:var(--ink)">${esc(n.body)}</p></div>`).join('') : '<div class="meta" style="padding:0 4px">No notes.</div>'}

      <div class="section-title">What changed</div>
      ${b ? briefBlock(b) : `<button class="btn secondary block" onclick="App.generateBrief('${e.symbol}', '${eid}')">Generate brief ✦</button>`}

      <div class="section-title">Your decision</div>
      ${reviewed ? `<div class="card"><b>Recorded: ${DECISION_LABEL[e.decision]}</b></div>` : `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        ${Object.entries(DECISION_LABEL).map(([k, l]) => `<button class="btn ${r.decision === k ? 'primary' : 'secondary'}" onclick="App.pickDecision('${eid}','${k}')">${l}</button>`).join('')}
      </div>
      ${r.decision === 'snooze' ? `<label class="lbl">Ask me again in</label><div class="seg">${[7, 30, 90].map((d) => `<button class="${r.snooze === d ? 'on' : ''}" onclick="App.pickSnooze('${eid}',${d})">${d === 7 ? '1 week' : d === 30 ? '1 month' : '3 months'}</button>`).join('')}</div>` : ''}
      ${r.decision === 'plan_to_sell' ? `<div class="card" style="margin-top:10px"><p style="margin:0">Investor Buddy never sells for you. When you’re ready, sell in Kite. The next sync will find the sale and ask you why.</p>
        <button class="btn kite small" style="margin-top:10px" onclick="App.openKite('${e.symbol}')">Open ${e.symbol} in Kite ↗</button></div>` : ''}
      ${r.decision === 'revise' ? `<div class="meta" style="margin:10px 4px">You’ll edit the thesis after recording this.</div>` : ''}
      <label class="lbl">Why? (optional)</label>
      <textarea style="min-height:70px" placeholder="e.g. Growth still above my 10% line, holding." oninput="App.reviewComment('${eid}',this.value)">${esc(r.comment)}</textarea>
      <button class="btn primary block" style="margin-top:12px" ${r.decision ? '' : 'disabled'} onclick="App.recordDecision('${eid}')">Record decision</button>`}
    </div>`;
  };

  // ----- account -----
  screens.account = () => {
    const u = db.user;
    const kiteAlerts = db.triggers.filter((t) => t.runs_on === 'kite_alert' && t.status === 'active').length;
    return topbar('Account') + `<div class="pad">
      <div class="card"><div class="row"><div class="tic" style="width:44px;height:44px;border-radius:50%;background:var(--brand-soft);display:grid;place-items:center;font-weight:700;color:var(--brand)">${u.name[0]}</div>
        <div class="grow"><h3>${esc(u.name)}</h3><div class="meta">Zerodha · ${u.kite_user_id}</div></div><span class="pill active">Connected</span></div></div>

      <div class="section-title">Kite connection</div>
      <div class="card"><ul class="clean">
        <li><span class="grow">Session</span><span class="meta">Ends 6:00 AM tomorrow</span></li>
        <li><span class="grow">Last sync</span><span class="meta">${rel(u.last_synced_at)}</span></li>
        <li><span class="grow">Holdings synced</span><span class="meta">${db.holdings.length}</span></li>
        <li><span class="grow">Alerts created in Kite</span><span class="meta">${kiteAlerts}</span></li>
      </ul><button class="btn secondary block" style="margin-top:8px" onclick="App.syncNow()">↻ Sync now</button></div>

      <div class="section-title">Data</div>
      <div class="card"><ul class="clean">
        <li><span class="grow">Event &amp; news feed</span><span class="pill active">${db.integrations.data_feed.status}</span></li>
        <li><span class="grow meta">${db.integrations.data_feed.covers.join(' · ')}</span></li>
      </ul></div>

      <div class="section-title">Notifications</div>
      <div class="card"><ul class="clean">
        <li><span class="grow">Time &amp; event triggers</span><input type="checkbox" checked></li>
        <li><span class="grow">New trade found on sync</span><input type="checkbox" checked></li>
        <li><span class="grow">Weekly “unreviewed” reminder</span><input type="checkbox"></li>
        <li><span class="grow meta">Price alerts are sent by the Kite app.</span></li>
      </ul></div>

      <div class="section-title">What Investor Buddy never does</div>
      <div class="card"><ul class="clean">
        <li><span>✕</span><span class="grow">Place, change or cancel orders</span></li>
        <li><span>✕</span><span class="grow">Recommend stocks or tell you to buy or sell</span></li>
        <li><span>✕</span><span class="grow">Show Kite prices or charts (open Kite for those)</span></li>
      </ul></div>
      <button class="btn secondary block" onclick="App.logout()">Sign out</button>
      <div class="notice">UI mock · v1 on Zerodha · data is illustrative</div>
    </div>`;
  };

  // ---------- router ----------
  const TABS = ['home', 'triggers', 'inbox', 'account'];
  function render() {
    const [, route = 'login', arg] = (location.hash || '#/login').split('/');
    const fn = screens[route] || screens.home;
    const el = $('#screen');
    const keep = el.dataset.route === location.hash ? el.scrollTop : 0;
    el.innerHTML = fn(decodeURIComponent(arg || ''));
    el.dataset.route = location.hash;
    el.scrollTop = keep;
    const tb = $('#tabbar');
    const activeTab = TABS.includes(route) ? route : route === 'stock' || route === 'note' || route === 'brief' || route === 'new-trigger' ? 'home' : route === 'review' ? 'inbox' : null;
    tb.style.display = route === 'login' || route === 'capture' ? 'none' : 'flex';
    tb.innerHTML = tabbar(activeTab);
    document.querySelectorAll('#index a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === location.hash));
  }
  window.addEventListener('hashchange', () => { closeSheet(); render(); });

  // ---------- actions (each stands in for an API call) ----------
  const actions = {
    go, render, closeSheet,
    reset() { db = structuredClone(window.MOCK); Object.assign(ui, { capture: null, note: null, newTrigger: null, review: {}, stockTab: 'thesis' }); render(); toast('Mock data reset'); },

    // Kite Connect login flow -> POST /auth/kite/callback
    login() { toast('Redirecting to Kite login… (mocked)'); setTimeout(() => go(pendingSync().length ? `#/capture/${pendingSync()[0].id}` : '#/home'), 700); },
    logout() { go('#/login'); },

    // POST /sync  -> compares Kite holdings with last snapshot, emits sync_events
    syncNow() { db.user.last_synced_at = NOW.toISOString(); toast(pendingSync().length ? `Synced. ${pendingSync().length} trade still needs a reason.` : 'Synced with Kite. No new trades.'); render(); },

    openStock(sym) { ui.stockTab = 'thesis'; go(`#/stock/${sym}`); },
    stockTab(k) { ui.stockTab = k; render(); },
    openKite(sym) { toast(`Opens ${sym} in the Kite app (deep link)`); },

    // capture flow
    setCaptureText(v) { ui.capture.text = v; const b = document.querySelector('.screen .btn.primary'); if (b) b.disabled = !v.trim(); },
    useExample() { ui.capture.text = EXAMPLE_WHY; render(); },
    recordVoice() {
      const c = ui.capture;
      if (c.recording) return;
      c.recording = true; render();
      setTimeout(() => { c.recording = false; c.text = EXAMPLE_WHY; render(); toast('Voice note transcribed'); }, 1600);
    },
    // POST /theses/draft { raw_reason } -> AI draft
    draftThesis() {
      const c = ui.capture;
      c.draft = {
        summary: 'Fast, profitable store expansion (Zudio) in tier-2 cities drives long growth.',
        assumptions: ['Store additions keep pace in tier-2 and tier-3 cities', 'New stores turn profitable within a year', 'Value fashion demand stays strong'],
        change_my_mind: ['Store additions slow down for two quarters', 'Operating margin falls below 15%'],
        horizon: '3–5 years',
      };
      c.proposals = [
        { type: 'event', label: 'Quarterly results announced', why: 'to check store additions and margin', on: true },
        { type: 'pct_move', label: 'Falls 20% below my average', why: 'a big move worth re-reading your thesis', on: true },
        { type: 'time', label: 'Review in 6 months', why: 'a regular check on a 3–5 year holding', on: false },
      ];
      c.step = 2; render();
    },
    editDraft(k, v) { ui.capture.draft[k] = ['assumptions', 'change_my_mind'].includes(k) ? v.split('\n').filter((x) => x.trim()) : v; },
    captureStep(n) { ui.capture.step = n; render(); },
    toggleProposal(i) { ui.capture.proposals[i].on = !ui.capture.proposals[i].on; },
    skipCapture() { toast('We’ll remind you next time you open Investor Buddy'); go('#/home'); },
    // POST /theses + POST /triggers (Kite alerts created for price types)
    saveCapture() {
      const c = ui.capture;
      const se = db.sync_events.find((s) => s.id === c.seId);
      const tid = id('th');
      db.theses.push({ id: tid, symbol: se.symbol, status: 'intact', created_at: NOW.toISOString(), raw_reason: c.text, ...c.draft });
      const h = holding(se.symbol);
      h.thesis_id = tid;
      c.proposals.filter((p) => p.on).forEach((p) => {
        const runs = runsOnFor(p.type);
        const trig = { id: id('t'), thesis_id: tid, symbol: se.symbol, type: p.type, runs_on: runs, status: 'active', label: p.label, params: {}, created_at: NOW.toISOString() };
        if (p.type === 'event') trig.params = { event: 'results', expected_on: inDays(45) };
        if (p.type === 'time') trig.params = { review_on: inDays(180) };
        if (p.type === 'pct_move') trig.params = { direction: 'down', percent: 20, level: +(h.average_price * 0.8).toFixed(1) };
        if (runs === 'kite_alert') trig.kite_alert_name = `IB·${tid}·${trig.id}`;
        db.triggers.push(trig);
      });
      se.status = 'done';
      ui.capture = null; ui.stockTab = 'thesis';
      go(`#/stock/${se.symbol}`);
      toast('Thesis saved. Price triggers created as Kite alerts.');
    },

    // notes: POST /theses/:id/notes  -> returns optional AI trigger proposal
    noteField(k, v, silent) { ui.note[k] = v; if (!silent) render(); },
    saveNote() {
      const n = ui.note;
      if (!n.body.trim()) return toast('Write something first');
      const th = thesisBySym(n.sym);
      const note = { id: id('n'), thesis_id: th.id, created_at: NOW.toISOString(), kind: n.kind, stance: n.stance, body: n.body, url: n.url || undefined };
      db.notes.push(note);
      if (n.stance === 'weakens' && th.status === 'intact') th.status = 'weakening';
      const prop = proposeFromNote(n.body, holding(n.sym));
      ui.note = null; ui.stockTab = 'notes';
      go(`#/stock/${n.sym}`);
      if (prop) {
        const trig = { id: id('t'), thesis_id: th.id, symbol: n.sym, status: 'proposed', origin_note_id: note.id, created_at: NOW.toISOString(), runs_on: runsOnFor(prop.type), ...prop };
        db.triggers.push(trig);
        setTimeout(() => sheet(`<div class="ai-tag">✦ AI SUGGESTS A TRIGGER FROM YOUR NOTE</div>
          <div style="margin-top:10px">${triggerRow(trig, { actions: false })}</div>
          <div class="btnrow"><button class="btn secondary" onclick="App.closeSheet();App.toastMsg('Saved as a proposal in Triggers')">Not now</button>
          <button class="btn primary" onclick="App.closeSheet();App.confirmTrigger('${trig.id}')">Turn it on</button></div>`), 250);
      } else toast('Note saved');
    },
    toastMsg: toast,

    // triggers
    filterTriggers(k) { ui.triggerFilter = k; render(); },
    // POST /triggers/:id/confirm -> for kite_alert types, backend calls Kite Alerts API
    confirmTrigger(tid) {
      const t = db.triggers.find((x) => x.id === tid);
      t.status = 'active';
      if (t.runs_on === 'kite_alert') t.kite_alert_name = `IB·${t.thesis_id}·${t.id}`;
      render();
      toast(t.runs_on === 'kite_alert' ? 'Created as an alert in your Kite account' : 'Trigger on. Investor Buddy will notify you.');
    },
    // DELETE /triggers/:id  (also deletes the Kite alert if any)
    dismissTrigger(tid) {
      const t = db.triggers.find((x) => x.id === tid);
      const wasActive = t.status === 'active';
      t.status = 'dismissed'; render();
      toast(wasActive && t.runs_on === 'kite_alert' ? 'Trigger off. Kite alert deleted.' : 'Trigger dismissed');
    },
    ntField(k, v, silent) { ui.newTrigger[k] = v; if (!silent) render(); },
    saveNewTrigger() {
      const t = ui.newTrigger; const th = thesisBySym(t.sym); const h = holding(t.sym);
      let label, params;
      if (t.type === 'pct_move') { label = `${t.direction === 'down' ? 'Falls' : 'Rises'} ${t.percent}% ${t.direction === 'down' ? 'below' : 'above'} my average`; params = { direction: t.direction, percent: +t.percent, reference: 'average_price', level: +(h.average_price * (1 + (t.direction === 'down' ? -1 : 1) * t.percent / 100)).toFixed(1) }; }
      else if (t.type === 'price') { if (!t.level) return toast('Enter a price'); label = `${t.direction === 'down' ? 'Falls below' : 'Rises above'} ${inr(t.level)}`; params = { direction: t.direction, level: +t.level }; }
      else if (t.type === 'target') { if (!t.level) return toast('Enter a target'); label = `Reaches my target of ${inr(t.level)}`; params = { direction: 'up', level: +t.level }; }
      else if (t.type === 'time') { label = `Review in ${t.days < 365 ? Math.round(t.days / 30) + ' months' : '1 year'}`; params = { review_on: inDays(+t.days) }; }
      else { label = { results: 'Quarterly results announced', business_update: 'Business update released', dividend: 'Dividend / corporate action', agm: 'AGM or analyst meet' }[t.event]; params = { event: t.event, expected_on: inDays(40) }; }
      const trig = { id: id('t'), thesis_id: th.id, symbol: t.sym, type: t.type, runs_on: runsOnFor(t.type), status: 'proposed', label, params, created_at: NOW.toISOString() };
      db.triggers.push(trig);
      ui.newTrigger = null; ui.stockTab = 'triggers';
      go(`#/stock/${t.sym}`);
      actions.confirmTrigger(trig.id);
    },

    // POST /theses/:id/briefs
    generateBrief(sym, backTo) {
      const th = thesisBySym(sym);
      ui.briefLoading = !backTo; if (!backTo) render();
      setTimeout(() => {
        db.briefs[th.id] = db.briefs[th.id] ? { ...db.briefs[th.id], generated_at: NOW.toISOString() } : {
          generated_at: NOW.toISOString(), since: th.created_at,
          summary: 'No change-my-mind condition has been met. Recent news is mostly in line with your thesis.',
          assumption_checks: th.assumptions.map((a, i) => ({ assumption: a, verdict: i === th.assumptions.length - 1 ? 'at_risk' : 'holds' })),
          items: [
            { headline: '[Sample] Quarterly results in line with estimates', source: 'Company filing', date: inDays(-20), impact: 'supports' },
            { headline: '[Sample] Sector peers report slower demand', source: 'News', date: inDays(-8), impact: 'challenges' },
          ],
        };
        ui.briefLoading = false; render();
      }, backTo ? 400 : 1200);
    },

    // review: POST /trigger-events/:id/decision
    pickDecision(eid, d) { ui.review[eid].decision = d; render(); },
    pickSnooze(eid, d) { ui.review[eid].snooze = d; render(); },
    reviewComment(eid, v) { ui.review[eid].comment = v; },
    recordDecision(eid) {
      const e = db.trigger_events.find((x) => x.id === eid);
      const r = ui.review[eid];
      const th = thesisById(e.thesis_id);
      db.decisions.push({ id: id('d'), thesis_id: th.id, trigger_event_id: eid, decision: r.decision, comment: r.comment, created_at: NOW.toISOString() });
      e.status = 'reviewed'; e.decision = r.decision;
      th.status = r.decision === 'plan_to_sell' ? 'weakening' : 'intact';
      if (r.decision === 'snooze') {
        db.triggers.push({ id: id('t'), thesis_id: th.id, symbol: th.symbol, type: 'time', runs_on: 'scheduler', status: 'active', label: 'Snoozed review', params: { review_on: inDays(r.snooze) }, created_at: NOW.toISOString() });
      }
      if (r.decision === 'revise') { go(`#/stock/${th.symbol}`); ui.stockTab = 'thesis'; setTimeout(() => actions.reviseThesis(th.symbol), 200); }
      else go('#/inbox');
      toast(`Recorded: ${DECISION_LABEL[r.decision]}`);
    },

    // PATCH /theses/:id
    reviseThesis(sym) {
      const th = thesisBySym(sym);
      sheet(`<h3 style="margin:0 0 4px">Revise ${sym} thesis</h3><div class="meta">The old version stays in History.</div>
        <label class="lbl">Thesis in one line</label><textarea id="rv-sum" style="min-height:60px">${esc(th.summary)}</textarea>
        <label class="lbl">What has to stay true</label><textarea id="rv-as">${esc(th.assumptions.join('\n'))}</textarea>
        <label class="lbl">What would change my mind</label><textarea id="rv-cm">${esc(th.change_my_mind.join('\n'))}</textarea>
        <button class="btn primary block" style="margin-top:14px" onclick="App.saveRevision('${sym}')">Save revision</button>`);
    },
    saveRevision(sym) {
      const th = thesisBySym(sym);
      const lines = (s) => $(s).value.split('\n').filter((x) => x.trim());
      th.summary = $('#rv-sum').value; th.assumptions = lines('#rv-as'); th.change_my_mind = lines('#rv-cm');
      db.decisions.push({ id: id('d'), thesis_id: th.id, trigger_event_id: null, decision: 'revise', comment: 'Thesis revised.', created_at: NOW.toISOString() });
      closeSheet(); render(); toast('Thesis revised');
    },
  };

  // Mock of the AI step that turns a note into a trigger proposal.
  function proposeFromNote(text, h) {
    const pct = text.match(/(\d{1,2})\s?%/);
    if (pct) {
      const p = +pct[1]; const up = /rise|up|gain/i.test(text) && !/drop|fall|down/i.test(text);
      return { type: 'pct_move', label: `${up ? 'Rises' : 'Falls'} ${p}% ${up ? 'above' : 'below'} my average`, params: { direction: up ? 'up' : 'down', percent: p, reference: 'average_price', level: +(h.average_price * (1 + (up ? 1 : -1) * p / 100)).toFixed(1) }, ai_reason: `You mentioned a ${p}% move.` };
    }
    const price = text.match(/₹\s?([\d,]{3,})/);
    if (price) { const lvl = +price[1].replace(/,/g, ''); return { type: 'price', label: `Crosses ${inr(lvl)}`, params: { direction: lvl < h.average_price ? 'down' : 'up', level: lvl }, ai_reason: `You mentioned ${inr(lvl)}.` }; }
    if (/result|quarter|\bq[1-4]\b|earnings/i.test(text)) return { type: 'event', label: 'Next quarterly results announced', params: { event: 'results', expected_on: inDays(40) }, ai_reason: 'You want to check this against the next results.' };
    if (/month|review|revisit|week|later/i.test(text)) return { type: 'time', label: 'Review in 3 months', params: { review_on: inDays(90) }, ai_reason: 'You asked to come back to this later.' };
    return null;
  }

  render();
  return actions;
})();
