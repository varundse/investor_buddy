// Import page: read CSV in the browser -> POST /api/imports/preview -> show changes -> POST /api/imports/commit.
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const BROKER = { zerodha: 'Zerodha', indmoney: 'INDmoney', vested: 'Vested' };
  const LABEL = { new: 'New', more: 'Bought more', fewer: 'Sold some', sold: 'Sold', kept: 'Kept (not in file)', average_changed: 'Avg changed', unchanged: 'Unchanged' };
  const num = (n, d = 2) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: d });
  const money = (n, cur) => (n == null ? '—' : (cur === 'USD' ? '$' : '₹') + num(n, 4));
  const qty = (n) => num(n, 6);

  let file = null; // { name, text }
  let lastPreview = null;

  async function api(path, body) {
    const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
    const data = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
    return { status: r.status, data };
  }

  function pick(f) {
    if (!f) return;
    if (f.size > 1_000_000) { renderErrors({ errors: [{ line: 0, message: 'The file is larger than 1 MB.' }] }); return; }
    const reader = new FileReader();
    reader.onload = () => { file = { name: f.name, text: String(reader.result) }; $('fileLabel').textContent = f.name; preview(); };
    reader.readAsText(f);
  }

  async function preview() {
    if (!file) return;
    $('result').innerHTML = '';
    $('preview').innerHTML = '<div class="card"><div class="meta">Checking the file…</div></div>';
    const { status, data } = await api('/api/imports/preview', { file_name: file.name, csv: file.text, missing_as_sold: $('missingAsSold').checked });
    if (status === 422) return renderErrors(data);
    if (!data.ok) return renderErrors({ errors: [{ line: 0, message: data.error || 'Something went wrong.' }] });
    lastPreview = data;
    renderPreview(data);
  }

  function renderErrors(d) {
    lastPreview = null;
    const rows = d.errors.slice(0, 200);
    $('preview').innerHTML = `<div class="card errbox">
      <h3>${d.errors.length} problem${d.errors.length === 1 ? '' : 's'} found — nothing was imported</h3>
      <p>Fix the file and upload it again.${d.valid_rows ? ` ${d.valid_rows} other row(s) were fine.` : ''}</p>
      <table class="tbl" style="margin-top:12px"><thead><tr><th>Line</th><th>Column</th><th>Value</th><th>Problem</th></tr></thead><tbody>
      ${rows.map((e) => `<tr><td>${e.line || '—'}</td><td>${e.column ? `<code>${esc(e.column)}</code>` : '—'}</td><td>${esc(e.value ?? '')}</td><td>${esc(e.message)}</td></tr>`).join('')}
      </tbody></table>${d.errors.length > rows.length ? `<p class="notice">…and ${d.errors.length - rows.length} more.</p>` : ''}</div>`;
  }

  function tradeCell(c) {
    if (!c.trade) return '—';
    const t = c.trade;
    return `<b>${t.side === 'BUY' ? 'Buy' : 'Sell'}</b> ${qty(t.quantity)} @ ${money(t.price, c.currency)}${t.estimate ? ' <span class="est" title="Implied from the change in average price, or priced from the latest quote">est.</span>' : ''}`;
  }

  function renderPreview(d) {
    const changed = d.brokers.reduce((a, b) => a + b.changes.filter((c) => c.trade || c.change === 'average_changed').length, 0);
    $('preview').innerHTML = `<div class="card">
      <h3>3 · Check the changes</h3>
      <p>${esc(d.file_name)} · ${d.rows} row${d.rows === 1 ? '' : 's'}. Nothing is saved until you import.</p>
      ${d.brokers.map((b) => `
        <div class="bhead"><span class="pill broker ${b.broker}">${BROKER[b.broker]}</span>
          <span class="meta">${b.baseline ? 'First import for this broker: trades are recorded as your opening portfolio, without "why did you buy?" prompts.' : 'Changes since the last import create "why did you buy/sell?" prompts in the Inbox.'}${b.creates_connection ? ' A CSV connection will be created.' : ''}</span>
          <span class="sum">${Object.entries(b.summary).filter(([, n]) => n).map(([k, n]) => `<span class="pill ch-${k}">${n} ${LABEL[k].toLowerCase()}</span>`).join('')}</span></div>
        <table class="tbl"><thead><tr><th>Stock</th><th>Change</th><th class="r">Before</th><th class="r">After</th><th>Recorded trade</th></tr></thead><tbody>
        ${b.changes.map((c) => `<tr class="${c.change === 'unchanged' ? 'quiet' : ''}">
          <td><b>${esc(c.symbol)}</b> <span class="meta">${esc(c.exchange)}</span>${c.new_instrument ? ' <span class="pill none" title="Not in the instrument list yet; it will be added">new to IB</span>' : ''}</td>
          <td><span class="pill ch-${c.change}">${LABEL[c.change]}</span></td>
          <td class="r">${c.old_quantity ? `${qty(c.old_quantity)} @ ${money(c.old_average, c.currency)}` : '—'}</td>
          <td class="r">${c.new_quantity ? `${qty(c.new_quantity)} @ ${money(c.new_average ?? c.old_average, c.currency)}` : '—'}</td>
          <td>${tradeCell(c)}</td></tr>`).join('')}
        </tbody></table>`).join('')}
      <div class="foot-actions"><span class="meta">${changed ? `${changed} change${changed === 1 ? '' : 's'} will be saved.` : 'Holdings match the database; importing only updates the sync time.'}</span>
        <button class="btn secondary" id="cancel">Cancel</button><button class="btn primary" id="commit">Import</button></div></div>`;
    $('cancel').onclick = reset;
    $('commit').onclick = commitImport;
  }

  async function commitImport() {
    const btn = $('commit'); btn.disabled = true; btn.textContent = 'Importing…';
    const { status, data } = await api('/api/imports/commit', { file_name: file.name, csv: file.text, missing_as_sold: lastPreview.missing_as_sold, preview_token: lastPreview.preview_token });
    if (status === 409) { $('result').innerHTML = `<div class="card errbox"><h3>Holdings changed</h3><p>${esc(data.error)} Showing the updated changes.</p></div>`; return preview().then(() => {}); }
    if (!data.ok) { btn.disabled = false; btn.textContent = 'Import'; $('result').innerHTML = `<div class="card errbox"><h3>Import failed</h3><p>${esc(data.error || (data.errors || []).map((e) => e.message).join(' '))}</p></div>`; return; }
    $('preview').innerHTML = '';
    $('result').innerHTML = `<div class="card okbox"><h3>✓ Imported</h3>
      ${data.brokers.map((b) => `<p><span class="pill broker ${b.broker}">${BROKER[b.broker]}</span> ${b.trades} trade${b.trades === 1 ? '' : 's'} recorded${b.prompts ? `, ${b.prompts} "why?" prompt${b.prompts === 1 ? '' : 's'} added to the Inbox` : ''}${b.baseline ? ' (opening portfolio)' : ''}.</p>`).join('')}</div>`;
    file = null; lastPreview = null; $('file').value = ''; $('fileLabel').textContent = 'Choose a CSV file';
    loadHoldings();
  }

  function reset() { file = null; lastPreview = null; $('file').value = ''; $('fileLabel').textContent = 'Choose a CSV file'; $('preview').innerHTML = ''; }

  async function loadHoldings() {
    const { data } = await api('/api/holdings');
    const h = data.holdings || [];
    $('holdings').innerHTML = h.length ? `<table class="tbl"><thead><tr><th>Stock</th><th>Broker</th><th class="r">Quantity</th><th class="r">Avg price</th><th>First bought</th><th>Synced</th></tr></thead><tbody>
      ${h.map((x) => `<tr><td><b>${esc(x.symbol)}</b> <span class="meta">${esc(x.exchange)} · ${esc(x.name)}</span></td><td><span class="pill broker ${x.broker}">${BROKER[x.broker]}</span></td>
        <td class="r">${qty(x.quantity)}</td><td class="r">${money(x.average_price, x.currency)}</td>
        <td>${x.first_bought_on ? new Date(x.first_bought_on).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</td>
        <td class="meta">${new Date(x.synced_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td></tr>`).join('')}
      </tbody></table>` : '<div class="card"><div class="meta">No holdings yet. Import a file to get started.</div></div>';
  }

  $('file').addEventListener('change', (e) => pick(e.target.files[0]));
  $('missingAsSold').addEventListener('change', () => file && preview());
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => pick(e.dataTransfer.files[0]));
  // Show the template the server actually serves, and warn if that server is older than this page.
  fetch('/api/imports/template.csv', { cache: 'no-store' }).then((r) => r.text()).then((t) => {
    $('tplPreview').textContent = t.trim();
    const cols = t.split(/\r?\n/)[0].split(',');
    if (!cols.includes('currency') || !cols.includes('exchange_rate')) {
      $('tplWarn').innerHTML = '<div class="card errbox"><b>The server is running an older version.</b> Its template has no <code>currency</code> / <code>exchange_rate</code> columns. Stop it (Ctrl+C) and run <code>npm start</code> again in <code>server/</code>, then reload this page.</div>';
    }
  }).catch(() => { $('tplPreview').textContent = 'Couldn’t load the template.'; });
  IBProfile.ready.then(loadHoldings); // only after a profile is chosen: everything here is that profile's
})();
