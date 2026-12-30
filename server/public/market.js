// Market data page: search Tiingo -> track (pull history into Postgres) -> shows on the Hub.
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const usd = (n) => (n == null ? '—' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const fmtDate = (d) => (d ? new Date(String(d).slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
  let tracked = [];
  let busy = new Set();

  async function api(path, body) {
    const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
    const data = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
    if (!r.ok && !data.error) data.error = `HTTP ${r.status}`;
    return { status: r.status, data };
  }
  const say = (html, kind = 'ok') => { $('msg').innerHTML = html ? `<div class="card ${kind === 'ok' ? 'okbox' : 'errbox'}">${html}</div>` : ''; };

  function sparkline(c) {
    if (!c || c.length < 2) return '';
    const pts = c.slice(-130).map((x) => x.close);
    const min = Math.min(...pts), max = Math.max(...pts), w = 120, h = 30;
    const d = pts.map((v, i) => `${(i / (pts.length - 1)) * w},${h - ((v - min) / (max - min || 1)) * h}`).join(' ');
    const up = pts[pts.length - 1] >= pts[0];
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-label="6-month trend"><polyline fill="none" stroke="${up ? '#1d7f47' : '#c23a3a'}" stroke-width="1.5" points="${d}"/></svg>`;
  }

  function renderTracked() {
    if (!tracked.length) { $('tracked').innerHTML = '<div class="card"><div class="meta">Nothing tracked yet. Search for a ticker above.</div></div>'; return; }
    $('tracked').innerHTML = `<table class="tbl"><thead><tr><th>Stock</th><th class="r">Price</th><th class="r">Day</th><th>6 months</th><th>History</th><th></th></tr></thead><tbody>
      ${tracked.map((t) => {
        const chg = t.ltp != null && t.prev_close ? (t.ltp / t.prev_close - 1) * 100 : null;
        const c = t.candles || [];
        const b = busy.has(t.symbol);
        return `<tr><td><a href="/mock/index.html#/stock/${encodeURIComponent(t.symbol)}"><b>${esc(t.symbol)}</b></a> <span class="meta">${esc(t.exchange)}</span><div class="meta">${esc(t.name)}${t.watchlist ? '' : ' · held'}</div></td>
          <td class="r">${usd(t.ltp)}<div class="meta">${t.intraday && t.as_of ? `<span title="Today's price from Tiingo IEX; replaced by the official close once it's published">today, ${nyTime(t.as_of)} ET</span>` : `close ${fmtDate(c.length ? c[c.length - 1].date : null)}`}</div></td>
          <td class="r ${chg == null ? '' : chg >= 0 ? 'up' : 'down'}">${chg == null ? '—' : `${chg >= 0 ? '▲' : '▼'} ${Math.abs(chg).toFixed(2)}%`}</td>
          <td>${sparkline(c)}</td>
          <td class="meta">${t.stored ? t.stored.days : c.length} trading days<br>since ${fmtDate(t.stored ? t.stored.first : c.length ? c[0].date : null)}</td>
          <td class="r"><button class="btn ghost small" data-refresh="${esc(t.symbol)}" ${b ? 'disabled' : ''}>${b ? 'Refreshing…' : '↻ Refresh'}</button>${t.watchlist ? `<button class="btn ghost small" data-untrack="${esc(t.symbol)}">Remove</button>` : ''}</td></tr>`;
      }).join('')}</tbody></table>`;
  }

  async function loadTracked() {
    const { data } = await api('/api/market/tracked');
    tracked = data.tracked || [];
    renderTracked();
  }

  let timer = null, seq = 0;
  async function search() {
    const q = $('q').value.trim();
    if (q.length < 1) { $('results').innerHTML = ''; return; }
    const my = ++seq;
    $('results').innerHTML = '<div class="meta" style="margin-top:10px">Searching…</div>';
    const { status, data } = await api('/api/market/search?q=' + encodeURIComponent(q));
    if (my !== seq) return; // a newer search started
    if (status !== 200) { $('results').innerHTML = `<p class="meta" style="color:var(--red)">${esc(data.error)}</p>`; return; }
    const rows = data.results || [];
    // Let users add an exact ticker even if search (beta) doesn't list it.
    const exact = /^[A-Za-z0-9.\-]{1,12}$/.test(q) && !rows.some((r) => r.ticker === q.toUpperCase()) ? [{ ticker: q.toUpperCase(), name: 'Add this ticker directly', asset_type: '' }] : [];
    const all = [...rows, ...exact];
    $('results').innerHTML = all.length ? `<div class="results">${all.map((r) => {
      const on = tracked.some((t) => t.symbol === r.ticker);
      return `<div class="as-row"><div class="grow"><b>${esc(r.ticker)}</b> <span class="meta">${esc(r.name)}</span>${r.asset_type ? ` <span class="pill none">${esc(r.asset_type)}</span>` : ''}</div>
        ${on ? '<span class="meta">On Hub ✓</span>' : `<button class="btn small primary" data-track="${esc(r.ticker)}">＋ Add</button>`}</div>`;
    }).join('')}</div>` : '<p class="meta">No matches.</p>';
  }

  async function track(ticker, btn) {
    if (btn) { btn.disabled = true; btn.textContent = 'Fetching…'; }
    say(`<p class="meta">Pulling ${esc(ticker)} from Tiingo…</p>`);
    const { data } = await api('/api/market/track', { ticker, years: Number($('years').value) });
    if (!data.ok) { say(`<h3>Couldn't add ${esc(ticker)}</h3><p>${esc(data.error)}</p>`, 'err'); if (btn) { btn.disabled = false; btn.textContent = '＋ Add'; } return; }
    say(`<h3>✓ ${esc(data.symbol)} added</h3><p>${esc(data.name)} · ${data.candles} trading days (${fmtDate(data.first_date)} – ${fmtDate(data.last_date)}) saved. <a href="/mock/index.html#/home">Open the Hub →</a></p>`);
    await loadTracked(); search();
  }

  const nyTime = (at) => new Date(at).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
  // What the refresh found for today (Tiingo IEX): prices, or why there were none.
  function intradayText(res) {
    const got = res.filter((r) => r.ok && r.intraday);
    const failed = res.filter((r) => r.ok && r.intraday_error);
    const parts = [];
    if (got.length) parts.push(`Today’s price: ${got.map((r) => `<b>${esc(r.symbol)}</b> ${usd(r.intraday.price)} at ${nyTime(r.intraday.as_of)} ET`).join(', ')}.`);
    else if (res.some((r) => r.ok)) parts.push('No price for today yet (the US market opens at 9:30 AM New York time), or today’s close is already in.');
    if (failed.length) parts.push(`Couldn’t get today’s price for ${failed.map((r) => `${esc(r.symbol)} (${esc(r.intraday_error)})`).join(', ')}.`);
    return parts.length ? `<p class="meta">${parts.join(' ')}</p>` : '';
  }

  async function refresh(ticker) {
    const list = ticker ? [ticker] : tracked.map((t) => t.symbol);
    list.forEach((s) => busy.add(s)); renderTracked();
    const { data } = await api('/api/market/refresh', ticker ? { ticker } : {});
    busy.clear();
    const res = data.results || [];
    const bad = res.filter((r) => !r.ok);
    say(bad.length ? `<h3>Some refreshes failed</h3>${bad.map((b) => `<p><b>${esc(b.symbol)}</b>: ${esc(b.error)}</p>`).join('')}`
      : `<p>Refreshed ${res.length} stock${res.length === 1 ? '' : 's'}${res.length ? ` · latest close ${fmtDate(res.map((r) => r.last_close_date).filter(Boolean).sort().pop())}` : ''}.</p>${intradayText(res)}`, bad.length ? 'err' : 'ok');
    loadTracked();
  }

  async function remove(ticker) {
    const { data } = await api('/api/market/untrack', { ticker });
    say(data.ok ? `<p>${esc(ticker)} removed from the Hub. Its price history stays in the database.</p>` : esc(data.error), data.ok ? 'ok' : 'err');
    loadTracked();
  }

  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-track],[data-refresh],[data-untrack]');
    if (!t) return;
    if (t.dataset.track) track(t.dataset.track, t);
    else if (t.dataset.refresh) refresh(t.dataset.refresh);
    else if (t.dataset.untrack) remove(t.dataset.untrack);
  });
  $('q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 500); });
  $('q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(timer); search(); } });
  $('refreshAll').addEventListener('click', () => refresh());

  api('/api/market/status').then(({ data }) => {
    if (!data.configured) {
      $('notConfigured').innerHTML = `<div class="card errbox"><h3>Tiingo isn't set up</h3><p>Start the server with your Tiingo API key: <code>TIINGO_API_KEY=… npm start</code>. Get a free key at tiingo.com (Account → API).</p></div>`;
      $('q').disabled = true; $('refreshAll').disabled = true;
    }
  });
  IBProfile.ready.then(loadTracked); // only after a profile is chosen
})();
