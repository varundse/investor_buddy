// Integration test: real PostgreSQL + HTTP API. Needs TEST_DATABASE_URL (schema ib is dropped and reloaded).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { createPool } from '../src/db.js';
import { createServer } from '../src/server.js';

const URL_ = process.env.TEST_DATABASE_URL;
const skip = !URL_ && 'TEST_DATABASE_URL not set';
let pool, server, base;

before(async () => {
  if (skip) return;
  const c = new pg.Client({ connectionString: URL_ });
  await c.connect();
  await c.query('DROP SCHEMA IF EXISTS ib CASCADE');
  await c.query(await readFile(new URL('../../db/schema.sql', import.meta.url), 'utf8'));
  await c.end();
  pool = createPool(URL_);
  server = createServer({ pool, devUserEmail: 'test@example.com' });
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(async () => { if (skip) return; server.close(); await pool.end(); });

const post = async (path, body) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, data: await r.json() }; };
const get = async (path) => (await fetch(base + path)).json();
const H = 'broker,symbol,exchange,quantity,average_price,currency,exchange_rate,first_bought_on,name\n';
async function importFile(csv, opts = {}) {
  const p = await post('/api/imports/preview', { file_name: 'f.csv', csv, ...opts });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  const c = await post('/api/imports/commit', { file_name: 'f.csv', csv, ...opts, preview_token: p.data.preview_token });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  return { preview: p.data, result: c.data };
}
const lots = async () => (await get('/api/holdings')).holdings.map((h) => `${h.broker}:${h.symbol}:${Number(h.quantity)}@${Number(h.average_price)}`).sort();
const q = (sql, args) => pool.query(sql, args).then((r) => r.rows);

test('first import is a baseline: holdings + trades, no prompts', { skip }, async () => {
  const csv = H + 'zerodha,HDFCBANK,NSE,40,1612.40,INR,85,2025-10-27,HDFC Bank\nzerodha,TITAN,NSE,10,3155,INR,85,,Titan\nvested,NVDA,NASDAQ,12.5,121.5,USD,1,,NVIDIA\n';
  const { preview, result } = await importFile(csv);
  assert.deepEqual(preview.brokers.map((b) => [b.broker, b.baseline, b.creates_connection, b.summary.new]), [['zerodha', true, true, 2], ['vested', true, true, 1]]);
  assert.deepEqual(result.brokers.map((b) => [b.trades, b.prompts]), [[2, 0], [1, 0]]);
  assert.deepEqual(await lots(), ['vested:NVDA:12.5@121.5', 'zerodha:HDFCBANK:40@1612.4', 'zerodha:TITAN:10@3155']);
  const [t] = await q(`SELECT to_char(executed_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS at, source, price_is_estimate FROM ib.trades t JOIN ib.instruments i ON i.id = t.instrument_id WHERE i.symbol = 'HDFCBANK'`);
  assert.deepEqual(t, { at: '2025-10-27 12:00', source: 'upload_inferred', price_is_estimate: false });
  assert.equal((await q("SELECT count(*)::int n FROM ib.broker_connections WHERE method = 'manual_upload'"))[0].n, 2);
});

test('second import diffs: more (implied price), fewer (quote price), sold, new, avg change; prompts raised', { skip }, async () => {
  await q(`INSERT INTO ib.quotes SELECT id, 1700, 1690, now() FROM ib.instruments WHERE symbol = 'HDFCBANK'`);
  // HDFCBANK 40 -> 30 (sell 10 @ quote 1700); TITAN 10@3155 -> 15@3280 (buy 5 @ implied 3530); NVDA untouched (vested not in file);
  // new INFY; zerodha DMART absent before -> new. Then a later file drops TITAN -> sold.
  const csv = H + 'zerodha,HDFCBANK,NSE,30,1612.40,INR,85,,\nzerodha,TITAN,NSE,15,3280,INR,85,,\nzerodha,INFY,NSE,3,1540,INR,85,,Infosys\n';
  const { preview, result } = await importFile(csv);
  const z = preview.brokers[0];
  const by = Object.fromEntries(z.changes.map((c) => [c.symbol, c]));
  assert.equal(z.baseline, false);
  assert.deepEqual([by.HDFCBANK.change, by.HDFCBANK.trade], ['fewer', { side: 'SELL', quantity: 10, price: 1700, estimate: true, on: null }]);
  assert.deepEqual([by.TITAN.change, by.TITAN.trade.side, by.TITAN.trade.quantity, by.TITAN.trade.price], ['more', 'BUY', 5, 3530]);
  assert.equal(by.INFY.change, 'new');
  assert.equal(by.INFY.new_instrument, true);
  assert.deepEqual(result.brokers[0].prompts, 3);
  assert.deepEqual(await lots(), ['vested:NVDA:12.5@121.5', 'zerodha:HDFCBANK:30@1612.4', 'zerodha:INFY:3@1540', 'zerodha:TITAN:15@3280']);
  const se = await q(`SELECT i.symbol, s.type, s.quantity::float q, s.status FROM ib.sync_events s JOIN ib.instruments i ON i.id = s.instrument_id ORDER BY 1`);
  assert.deepEqual(se, [{ symbol: 'HDFCBANK', type: 'SELL', q: 10, status: 'pending' }, { symbol: 'INFY', type: 'BUY', q: 3, status: 'pending' }, { symbol: 'TITAN', type: 'BUY', q: 5, status: 'pending' }]);
  assert.equal((await q(`SELECT name FROM ib.instruments WHERE symbol = 'INFY'`))[0].name, 'Infosys');
});

test('missing stock: sold by default, kept when missing_as_sold = false; avg-only change records no trade', { skip }, async () => {
  const csv = H + 'zerodha,HDFCBANK,NSE,30,1600,INR,85,,\nzerodha,INFY,NSE,3,1540,INR,85,,\n'; // TITAN missing, HDFCBANK avg changed
  const kept = await post('/api/imports/preview', { csv, missing_as_sold: false });
  assert.deepEqual(kept.data.brokers[0].summary, { new: 0, more: 0, fewer: 0, sold: 0, kept: 1, average_changed: 1, unchanged: 1 });
  const { result } = await importFile(csv);
  assert.equal(result.brokers[0].trades, 1); // only the TITAN sale
  assert.deepEqual(await lots(), ['vested:NVDA:12.5@121.5', 'zerodha:HDFCBANK:30@1600', 'zerodha:INFY:3@1540']);
  const [t] = await q(`SELECT t.side, t.quantity::float q, t.price::float p, t.price_is_estimate e FROM ib.trades t JOIN ib.instruments i ON i.id = t.instrument_id WHERE i.symbol = 'TITAN' AND t.side = 'SELL'`);
  assert.deepEqual(t, { side: 'SELL', q: 15, p: 3280, e: true }); // no quote -> priced at average, flagged as estimate
});

test('validation errors return 422 and write nothing', { skip }, async () => {
  const before = await lots();
  const r = await post('/api/imports/preview', { csv: H + 'zerodha,INFY,NASDAQ,3,1540,USD,1,,\n' });
  assert.equal(r.status, 422);
  assert.equal(r.data.errors[0].column, 'exchange');
  const c = await post('/api/imports/commit', { csv: H + 'zerodha,INFY,NASDAQ,3,1540,USD,1,,\n', preview_token: 'x' });
  assert.equal(c.status, 422);
  assert.deepEqual(await lots(), before);
});

test('stale preview is refused with 409; missing token 400', { skip }, async () => {
  const csv = H + 'vested,NVDA,NASDAQ,20,130,USD,1,,\n';
  const p = await post('/api/imports/preview', { csv });
  await importFile(H + 'vested,NVDA,NASDAQ,13,122,USD,1,,\n'); // someone else changes holdings in between
  const c = await post('/api/imports/commit', { csv, preview_token: p.data.preview_token });
  assert.equal(c.status, 409);
  assert.equal((await post('/api/imports/commit', { csv })).status, 400);
  assert.ok((await lots()).includes('vested:NVDA:13@122'));
});

test('re-importing the same file changes nothing', { skip }, async () => {
  const n = async () => (await q('SELECT count(*)::int n FROM ib.trades'))[0].n;
  const csv = H + 'vested,NVDA,NASDAQ,13,122,USD,1,,\n';
  const before = await n();
  const { preview } = await importFile(csv);
  assert.deepEqual(preview.brokers[0].summary.unchanged, 1);
  assert.equal(await n(), before);
  const list = await get('/api/imports');
  assert.ok(list.imports.length >= 5);
});

test('static files and path traversal', { skip }, async () => {
  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await fetch(base + '/mock/styles.css')).status, 200);
  assert.equal((await fetch(base + '/api/imports/template.csv')).headers.get('content-type'), 'text/csv; charset=utf-8');
  for (const p of ['/mock/../../db/schema.sql', '/mock/%2e%2e/%2e%2e/db/schema.sql', '/mock/..%2fui-mock-mobile/index.html']) {
    const s = (await fetch(base + p)).status;
    assert.ok([403, 404].includes(s), `${p} -> ${s}`);
  }
});
