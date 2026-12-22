// Profiles: pick a profile (cookie), and every API call only sees that profile's data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { createPool } from '../src/db.js';
import { createServer } from '../src/server.js';
import { createTiingo } from '../src/tiingo.js';

const URL_ = process.env.TEST_DATABASE_URL;
const skip = !URL_ && 'TEST_DATABASE_URL not set';
let pool, server, base;

// Fake Tiingo with one US stock.
async function fakeFetch(url) {
  const u = new URL(url);
  const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
  if (u.pathname === '/tiingo/daily/msft') return json({ ticker: 'MSFT', name: 'Microsoft', exchangeCode: 'NASDAQ', startDate: '1986-03-13' });
  if (u.pathname === '/tiingo/daily/msft/prices') return json([{ date: '2026-12-17T00:00:00.000Z', close: 400 }, { date: '2026-12-18T00:00:00.000Z', close: 410 }]);
  return json({ detail: 'Not found.' }, 404);
}

// A tiny browser: keeps the ib_profile cookie like a real one would.
function browser() {
  let cookie = '';
  const call = async (path, body) => {
    const r = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const sc = r.headers.get('set-cookie');
    if (sc) { const m = sc.match(/ib_profile=([^;]*)/); cookie = m && m[1] ? `ib_profile=${m[1]}` : ''; }
    return { status: r.status, data: await r.json(), setCookie: sc };
  };
  return { call, get cookie() { return cookie; }, set cookie(v) { cookie = v; } };
}

before(async () => {
  if (skip) return;
  const c = new pg.Client({ connectionString: URL_ });
  await c.connect();
  await c.query('DROP SCHEMA IF EXISTS ib CASCADE');
  await c.query(await readFile(new URL('../../db/schema.sql', import.meta.url), 'utf8'));
  await c.end();
  pool = createPool(URL_);
  server = createServer({ pool, tiingo: createTiingo({ apiKey: 'k', fetchImpl: fakeFetch }), devUserEmail: null }); // no fallback user
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (skip) return; server.close(); await pool.end(); });

test('without a profile, data endpoints answer 401 no_profile and nothing is created', { skip }, async () => {
  const b = browser();
  const r = await b.call('/api/hub');
  assert.equal(r.status, 401);
  assert.equal(r.data.code, 'no_profile');
  assert.equal((await b.call('/api/notes', { symbol: 'MSFT', body: 'x' })).status, 401);
  assert.equal((await b.call('/api/holdings')).status, 401);
  const p = await b.call('/api/profiles');
  assert.deepEqual(p.data, { profiles: [], current: null });
  b.cookie = 'ib_profile=00000000-0000-4000-8000-000000000000'; // a profile that doesn't exist
  assert.equal((await b.call('/api/hub')).status, 401);
  b.cookie = 'ib_profile=not-a-uuid';
  assert.equal((await b.call('/api/hub')).status, 401);
});

test('profiles are created, selected, listed, renamed; names are unique and validated', { skip }, async () => {
  const b = browser();
  const a = await b.call('/api/profiles', { name: '  Asha   K ' });
  assert.equal(a.status, 201);
  assert.equal(a.data.profile.name, 'Asha K');
  assert.match(a.setCookie, /ib_profile=[0-9a-f-]{36}; Path=\/; Max-Age=\d+; SameSite=Lax; HttpOnly/);
  assert.equal((await b.call('/api/profiles')).data.current, a.data.profile.id); // creating selects it
  assert.equal((await b.call('/api/profiles', { name: 'asha k' })).status, 409);
  assert.equal((await b.call('/api/profiles', { name: '   ' })).status, 422);
  assert.equal((await b.call('/api/profiles', { name: 'x'.repeat(41) })).status, 422);
  const r = await b.call('/api/profiles/rename', { id: a.data.profile.id, name: 'Asha' });
  assert.equal(r.data.profile.name, 'Asha');
  assert.equal((await b.call('/api/profiles/select', { id: '00000000-0000-4000-8000-000000000000' })).status, 404);
  const hub = await b.call('/api/hub');
  assert.equal(hub.status, 200);
  assert.equal(hub.data.user.name, 'Asha');
});

test('each profile sees only its own Hub, holdings, notes and imports', { skip }, async () => {
  const asha = browser(), ravi = browser();
  const ap = (await asha.call('/api/profiles', { name: 'Asha 2' })).data.profile;
  const rp = (await ravi.call('/api/profiles', { name: 'Ravi' })).data.profile;

  // Asha: track MSFT, import a holding, write a note
  assert.equal((await asha.call('/api/market/track', { ticker: 'MSFT', years: 1 })).status, 200);
  const csv = 'broker,symbol,exchange,quantity,average_price,currency,exchange_rate,first_bought_on,name\nzerodha,TITAN,NSE,15,3280,INR,85,2025-10-27,Titan Company\n';
  const pv = await asha.call('/api/imports/preview', { csv, file_name: 'a.csv' });
  assert.equal((await asha.call('/api/imports/commit', { csv, file_name: 'a.csv', preview_token: pv.data.preview_token })).status, 200);
  const note = (await asha.call('/api/notes', { symbol: 'MSFT', body: 'Asha’s private note', intent: 'buy' })).data.note;

  const ah = (await asha.call('/api/hub')).data;
  assert.deepEqual([ah.holdings.length, ah.notes.length, ah.dashboard.watchlist.length], [1, 1, 1]);

  // Ravi sees none of it
  const rh = (await ravi.call('/api/hub')).data;
  assert.equal(rh.user.id, rp.id);
  assert.deepEqual([rh.holdings, rh.notes, rh.trades, rh.connections, rh.dashboard.watchlist], [[], [], [], [], []]);
  assert.deepEqual(rh.prices, {});
  assert.deepEqual((await ravi.call('/api/holdings')).data.holdings, []);
  assert.deepEqual((await ravi.call('/api/imports')).data.imports, []);
  assert.deepEqual((await ravi.call('/api/market/tracked')).data.tracked, []);
  // ...and can't change it
  assert.equal((await ravi.call('/api/notes/update', { id: note.id, body: 'hijacked' })).status, 404);
  assert.equal((await ravi.call('/api/notes/delete', { id: note.id })).status, 404);
  assert.equal((await ravi.call('/api/market/untrack', { ticker: 'MSFT' })).status, 404);
  assert.equal((await asha.call('/api/hub')).data.notes[0].body, 'Asha’s private note');

  // Ravi's own baseline import is a baseline for him (Asha's holdings don't count)
  const rv = await ravi.call('/api/imports/preview', { csv, file_name: 'r.csv' });
  assert.equal(rv.data.brokers[0].baseline, true);

  // Switching profile in the same browser switches the data
  await asha.call('/api/profiles/select', { id: rp.id });
  assert.equal((await asha.call('/api/hub')).data.notes.length, 0);
  await asha.call('/api/profiles/select', { id: ap.id });
  assert.equal((await asha.call('/api/hub')).data.notes.length, 1);

  // The profile list shows names only
  const list = (await ravi.call('/api/profiles')).data;
  assert.equal(list.current, rp.id);
  assert.deepEqual(Object.keys(list.profiles[0]).sort(), ['created_at', 'id', 'name']);
});

test('deleting a profile deletes its data and clears the cookie if it was selected', { skip }, async () => {
  const b = browser();
  const p = (await b.call('/api/profiles', { name: 'Temp' })).data.profile;
  await b.call('/api/market/track', { ticker: 'MSFT', years: 1 });
  await b.call('/api/notes', { symbol: 'MSFT', body: 'temp note' });
  const d = await b.call('/api/profiles/delete', { id: p.id });
  assert.equal(d.status, 200);
  assert.match(d.setCookie, /ib_profile=; Path=\/; Max-Age=0/);
  assert.equal((await b.call('/api/hub')).status, 401);
  const n = (await pool.query('SELECT (SELECT count(*) FROM ib.notes WHERE user_id = $1)::int + (SELECT count(*) FROM ib.dashboard_items WHERE user_id = $1)::int AS n', [p.id])).rows[0].n;
  assert.equal(n, 0);
  assert.ok((await pool.query("SELECT 1 FROM ib.price_candles pc JOIN ib.instruments i ON i.id = pc.instrument_id WHERE i.symbol = 'MSFT'")).rowCount > 0); // shared prices stay
  assert.equal((await b.call('/api/profiles/delete', { id: p.id })).status, 404);
});
