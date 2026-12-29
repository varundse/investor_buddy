// Hub data (GET /api/hub), notes (POST /api/notes), history backfill and migration 002 against real PostgreSQL.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { createPool, checkDatabase } from '../src/db.js';
import { createServer } from '../src/server.js';
import { createTiingo } from '../src/tiingo.js';

const LAST = '2026-12-18';
const calls = [];
async function fakeFetch(url) {
  const u = new URL(url);
  calls.push({ path: u.pathname, startDate: u.searchParams.get('startDate') });
  const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
  if (u.pathname === '/tiingo/daily/msft') return json({ ticker: 'MSFT', name: 'Microsoft', exchangeCode: 'NASDAQ', startDate: '1986-03-13', endDate: LAST });
  if (u.pathname === '/tiingo/daily/msft/prices') {
    const out = []; let px = 300;
    for (let d = new Date(u.searchParams.get('startDate') + 'T00:00:00Z'); d <= new Date(LAST + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
      if ([0, 6].includes(d.getUTCDay())) continue;
      px += 0.1;
      out.push({ date: d.toISOString().slice(0, 10) + 'T00:00:00.000Z', open: px, high: px, low: px, close: +px.toFixed(2), adjClose: px, volume: 1 });
    }
    return json(out);
  }
  return json({ detail: 'Not found.' }, 404);
}

const URL_ = process.env.TEST_DATABASE_URL;
const skip = !URL_ && 'TEST_DATABASE_URL not set';
let pool, a, b; // a, b: two users' servers
const listen = async (s) => { await new Promise((r) => s.listen(0, r)); return `http://127.0.0.1:${s.address().port}`; };
const call = async (base, path, body) => {
  const r = await fetch(base + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  return { status: r.status, data: await r.json() };
};

before(async () => {
  if (skip) return;
  const c = new pg.Client({ connectionString: URL_ });
  await c.connect();
  await c.query('DROP SCHEMA IF EXISTS ib CASCADE');
  await c.query(await readFile(new URL('../../db/schema.sql', import.meta.url), 'utf8'));
  await c.end();
  pool = createPool(URL_);
  const tiingo = createTiingo({ apiKey: 'test-key', fetchImpl: fakeFetch });
  a = { server: createServer({ pool, tiingo, devUserEmail: 'hub-a@example.com' }) };
  b = { server: createServer({ pool, tiingo, devUserEmail: 'hub-b@example.com' }) };
  a.base = await listen(a.server); b.base = await listen(b.server);
});
after(async () => { if (skip) return; a.server.close(); b.server.close(); await pool.end(); });

test('a new user gets an empty Hub (no mock data)', { skip }, async () => {
  const { status, data } = await call(a.base, '/api/hub');
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.market_data, true);
  for (const k of ['holdings', 'trades', 'connections', 'notes', 'instruments']) assert.deepEqual(data[k], [], k);
  assert.deepEqual(data.prices, {});
  assert.deepEqual(data.dashboard, { hidden: [], watchlist: [] });
  assert.equal(data.fx.source, 'default');
  assert.equal(data.fx.USDINR, 88.4);
});

test('tracked stocks and imported holdings come back in the mock data shape', { skip }, async () => {
  calls.length = 0;
  const t = await call(a.base, '/api/market/track', { ticker: 'MSFT', years: 1 });
  assert.equal(t.status, 200, JSON.stringify(t.data));
  const csv = 'broker,symbol,exchange,quantity,average_price,currency,exchange_rate,first_bought_on,name\nzerodha,TITAN,NSE,15,3280,INR,85,2025-10-27,Titan Company\nindmoney,MSFT,NASDAQ,2,438,USD,1,,Microsoft\n';
  const p = await call(a.base, '/api/imports/preview', { csv, file_name: 'h.csv' });
  const cm = await call(a.base, '/api/imports/commit', { csv, file_name: 'h.csv', preview_token: p.data.preview_token });
  assert.equal(cm.status, 200, JSON.stringify(cm.data));

  const { data } = await call(a.base, '/api/hub');
  assert.deepEqual(data.holdings.map((h) => [h.broker, h.symbol, h.quantity]).sort(), [['indmoney', 'MSFT', 2], ['zerodha', 'TITAN', 15]]);
  assert.equal(data.holdings.find((h) => h.symbol === 'TITAN').first_bought_on, '2025-10-27T06:30:00.000Z'); // timestamptz, noon IST
  assert.match(data.holdings.find((h) => h.symbol === 'MSFT').first_bought_on, /^\d{4}-\d{2}-\d{2}T/); // blank in CSV -> import day
  assert.equal(typeof data.holdings[0].average_price, 'number');
  assert.deepEqual(data.dashboard.watchlist.map((w) => w.symbol), ['MSFT']);
  assert.deepEqual(data.connections.map((c) => [c.broker, c.name, c.method]).sort(), [['indmoney', 'INDmoney', 'manual_upload'], ['zerodha', 'Zerodha', 'manual_upload']]);
  assert.equal(data.trades.length, 2);
  const px = data.prices.MSFT;
  assert.equal(px.source, 'tiingo');
  assert.match(px.candles[0].date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(px.candles.at(-1).date, LAST);
  const yearAgo = (days) => new Date(Date.now() - 365.25 * 86400000 + days * 86400000).toISOString().slice(0, 10);
  assert.ok(px.candles[0].date <= yearAgo(4) && px.candles[0].date >= yearAgo(-4), px.candles[0].date); // ~1 year
  assert.equal(data.quotes.MSFT.ltp, px.candles.at(-1).close);
  assert.equal(data.prices.TITAN, undefined); // NSE: no Tiingo data
  // exchange rate from the CSV is kept per holding, and the latest INR one is this profile's rupee rate
  assert.deepEqual(data.holdings.map((h) => [h.symbol, h.fx_rate]).sort(), [['MSFT', 1], ['TITAN', 85]]);
  assert.equal(data.fx.USDINR, 85);
  assert.equal(data.fx.source, 'import');
  // importing does not put holdings on the Hub: only MSFT (tracked) is there; TITAN can be added explicitly
  assert.deepEqual(data.dashboard.watchlist.map((w) => w.symbol), ['MSFT']);
  const add = await call(a.base, '/api/dashboard/add', { symbol: 'titan' });
  assert.equal(add.status, 200, JSON.stringify(add.data));
  assert.deepEqual((await call(a.base, '/api/hub')).data.dashboard.watchlist.map((w) => w.symbol).sort(), ['MSFT', 'TITAN']);
  assert.equal((await call(a.base, '/api/dashboard/add', { symbol: 'NOPE' })).status, 404);
  assert.equal((await call(a.base, '/api/market/untrack', { ticker: 'TITAN' })).status, 200); // remove from Hub again
  assert.deepEqual(data.instruments.map((i) => i.symbol).sort(), ['MSFT', 'TITAN']);
});

test('notes are saved, validated, returned on the Hub and private to the user', { skip }, async () => {
  const n1 = await call(a.base, '/api/notes', { symbol: 'msft', kind: 'text', stance: 'strengthens', body: '  Azure growth re-accelerating  ' });
  assert.equal(n1.status, 201, JSON.stringify(n1.data));
  assert.equal(n1.data.note.symbol, 'MSFT');
  assert.equal(n1.data.note.body, 'Azure growth re-accelerating');
  assert.match(n1.data.note.id, /^[0-9a-f-]{36}$/);
  const n2 = await call(a.base, '/api/notes', { symbol: 'MSFT', kind: 'text', stance: 'neutral', intent: 'BUY', body: 'Pinned', anchor: { date: '2026-11-02', price: 412.5 } });
  assert.deepEqual(n2.data.note.anchor, { date: '2026-11-02', price: 412.5 });
  assert.equal(n2.data.note.intent, 'buy');
  assert.equal(n1.data.note.intent, null);
  const n3 = await call(a.base, '/api/notes', { symbol: 'TITAN', kind: 'voice', stance: 'weakens', body: 'transcript only, no audio file' });
  assert.equal(n3.status, 201, JSON.stringify(n3.data)); // allowed since migration 002
  const n4 = await call(a.base, '/api/notes', { symbol: 'MSFT', kind: 'link', stance: 'neutral', body: 'Earnings call', url: 'https://example.com/q2' });
  assert.equal(n4.data.note.url, 'https://example.com/q2');

  const bad = [
    [{ symbol: 'MSFT', body: '   ' }, 422, /empty/],
    [{ symbol: 'MSFT', body: 'x', kind: 'video' }, 422, /kind/],
    [{ symbol: 'MSFT', body: 'x', stance: 'bullish' }, 422, /stance/],
    [{ symbol: 'MSFT', body: 'x', intent: 'hold' }, 422, /intent/],
    [{ symbol: 'MSFT', body: 'x', kind: 'link' }, 422, /URL/],
    [{ symbol: 'MSFT', body: 'x', url: 'javascript:alert(1)' }, 422, /http/],
    [{ symbol: 'MSFT', body: 'x', anchor: { date: 'yesterday', price: 1 } }, 422, /anchor/],
    [{ symbol: 'NOPE', body: 'x' }, 404, /isn't in the database/],
    [{ body: 'x' }, 422, /symbol/],
  ];
  for (const [body, status, msg] of bad) {
    const r = await call(a.base, '/api/notes', body);
    assert.equal(r.status, status, JSON.stringify(body));
    assert.match(r.data.error, msg);
  }

  const { data } = await call(a.base, '/api/hub');
  assert.deepEqual(data.notes.map((n) => [n.symbol, n.kind, n.stance, n.intent]),
    [['MSFT', 'text', 'strengthens', null], ['MSFT', 'text', 'neutral', 'buy'], ['TITAN', 'voice', 'weakens', null], ['MSFT', 'link', 'neutral', null]]);
  assert.equal(data.notes[0].anchor, undefined);

  // edit: text, type and stance; partial updates; validation; only your own notes
  const u1 = await call(a.base, '/api/notes/update', { id: n2.data.note.id, body: ' Edited text ', intent: 'sell' });
  assert.equal(u1.status, 200, JSON.stringify(u1.data));
  assert.deepEqual([u1.data.note.body, u1.data.note.intent, u1.data.note.stance, u1.data.note.symbol], ['Edited text', 'sell', 'neutral', 'MSFT']);
  assert.deepEqual(u1.data.note.anchor, { date: '2026-11-02', price: 412.5 }); // anchor kept
  const u2 = await call(a.base, '/api/notes/update', { id: n2.data.note.id, stance: 'weakens' });
  assert.deepEqual([u2.data.note.body, u2.data.note.intent, u2.data.note.stance], ['Edited text', 'sell', 'weakens']);
  assert.equal((await call(a.base, '/api/notes/update', { id: n2.data.note.id, intent: 'hold' })).status, 422);
  assert.equal((await call(a.base, '/api/notes/update', { id: n2.data.note.id, body: '  ' })).status, 422);
  assert.equal((await call(a.base, '/api/notes/update', { id: n2.data.note.id })).status, 400);
  assert.equal((await call(b.base, '/api/notes/update', { id: n2.data.note.id, body: 'hijack' })).status, 404);
  const u3 = await call(a.base, '/api/notes/update', { id: n2.data.note.id, body: 'Pinned', intent: 'buy', stance: 'neutral' }); // back for the checks below
  assert.equal(u3.data.note.intent, 'buy');

  const other = await call(b.base, '/api/hub');
  assert.deepEqual(other.data.notes, []); // RLS + user filter
  assert.equal((await call(b.base, '/api/notes/delete', { id: n1.data.note.id })).status, 404); // not theirs
  assert.equal((await call(a.base, '/api/notes/delete', { id: n1.data.note.id })).status, 200);
  assert.equal((await call(a.base, '/api/hub')).data.notes.length, 3);
});

test('refresh with years backfills older history; without years it only tops up', { skip }, async () => {
  const before_ = (await call(a.base, '/api/hub')).data.prices.MSFT.candles;
  calls.length = 0;
  await call(a.base, '/api/market/refresh', { ticker: 'MSFT' });
  assert.equal(calls.find((c) => c.startDate).startDate, '2026-12-13'); // last stored day − 5

  calls.length = 0;
  const r = await call(a.base, '/api/market/refresh', { ticker: 'MSFT', years: 5 });
  assert.equal(r.data.results[0].ok, true, JSON.stringify(r.data));
  assert.ok(calls.find((c) => c.startDate).startDate < '2022-01-01');
  const after_ = (await call(a.base, '/api/hub')).data.prices.MSFT.candles;
  assert.ok(after_.length > before_.length * 4, `${before_.length} -> ${after_.length}`);
  assert.ok(after_[0].date < '2022-01-01');
  assert.equal(new Set(after_.map((c) => c.date)).size, after_.length); // no duplicate days

  calls.length = 0;
  await call(a.base, '/api/market/refresh', { ticker: 'MSFT', years: 5 }); // already covered: top-up only
  assert.equal(calls.find((c) => c.startDate).startDate, '2026-12-13');
});

test('migration 003 adds notes.intent to an older database and is safe to re-run', { skip }, async () => {
  const c = new pg.Client({ connectionString: URL_ });
  await c.connect();
  try {
    await c.query('ALTER TABLE ib.notes DROP COLUMN intent; DROP TYPE ib.note_intent');
    assert.match((await checkDatabase(pool)).join(), /db:migrate/);
    const sql = await readFile(new URL('../../db/migrations/003_note_intent.sql', import.meta.url), 'utf8');
    await c.query(sql);
    await c.query(sql);
    assert.deepEqual(await checkDatabase(pool), []);
    const r = await call(a.base, '/api/notes', { symbol: 'MSFT', body: 'after migration', intent: 'sell' });
    assert.equal(r.data.note.intent, 'sell');
  } finally { await c.end(); }
});

test('migration 002 drops the old attachment CHECK and is safe to re-run', { skip }, async () => {
  const c = new pg.Client({ connectionString: URL_ });
  await c.connect();
  try {
    await c.query(`ALTER TABLE ib.notes ADD CONSTRAINT notes_attachment_old CHECK (kind NOT IN ('screenshot', 'voice') OR attachment_key IS NOT NULL) NOT VALID`);
    assert.match((await checkDatabase(pool)).join(), /db:migrate/);
    const sql = await readFile(new URL('../../db/migrations/002_notes_without_attachments.sql', import.meta.url), 'utf8');
    await c.query(sql);
    await c.query(sql);
    assert.deepEqual(await checkDatabase(pool), []);
  } finally { await c.end(); }
});
