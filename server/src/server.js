// Investor Buddy API (portfolio CSV import) — node:http, no framework.
//
//   GET  /api/imports/template.csv   fixed-format template
//   POST /api/imports/preview        { file_name, csv, missing_as_sold } -> errors or per-broker changes + preview_token
//   POST /api/imports/commit         same body + preview_token            -> applied; 409 if holdings changed since preview
//   GET  /api/imports                recent imports
//   GET  /api/holdings               current lots (all brokers)
//   Market data (Tiingo end-of-day, needs TIINGO_API_KEY):
//   GET  /api/market/status          { configured }
//   GET  /api/market/search?q=       ticker/name search (US stocks + ETFs)
//   POST /api/market/track           { ticker, years } -> pull history into price_candles, add to Hub
//   GET  /api/hub                    -> holdings, prices, notes for the web app
//   POST /api/notes                  { symbol, kind, stance, body, url?, anchor? } -> save a note
//   POST /api/market/refresh         { ticker? }       -> fetch new days for one ticker or every tracked one
//   POST /api/market/untrack         { ticker }        -> remove from Hub (price history is kept)
//   GET  /api/market/tracked         Hub stocks with Tiingo data: quote + last ~420 daily closes
//   Static: /            -> public/ (import page, market.html)
//           /mock/...    -> ../ui-mock (shared stylesheet)
//
// PROFILES, NO LOGIN: the browser picks a profile (GET/POST /api/profiles…), kept in the ib_profile cookie,
// and every request runs as that user. No profile selected -> 401 { code: 'no_profile' } and the UI shows the picker.
// DEV_USER_EMAIL (optional) is a fallback user for requests without a profile, e.g. curl scripts and tests.
// Before going online, replace resolveUser() with a real session lookup: anyone can pick any profile.

import http from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPool, withUser, explainDbError, checkDatabase, describeTarget } from './db.js';
import { parseImport, TEMPLATE, MAX_BYTES } from './csv.js';
import { plan, commit, StaleError } from './importer.js';
import { createTiingo } from './tiingo.js';
import { trackTicker, trackedForHub, untrack } from './market.js';
import { loadHub, createNote, updateNote, deleteNote, addToDashboard } from './hub.js';
import { cookieProfile, selectCookie, clearCookie, getProfile, listProfiles, createProfile, renameProfile, deleteProfile, ProfileError } from './profiles.js';

const here = dirname(fileURLToPath(import.meta.url));
const STATIC = { '/mock/': join(here, '../../ui-mock'), '/': join(here, '../public') };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.svg': 'image/svg+xml' };

export function createServer({ pool, tiingo = createTiingo(), devUserEmail = process.env.DEV_USER_EMAIL || null }) {
  let devUserId = null;
  // The selected profile (cookie), else the DEV_USER_EMAIL fallback, else 401 so the UI asks "Who's using…?".
  async function resolveUser(req) {
    const picked = req && cookieProfile(req);
    if (picked && (await getProfile(pool, picked))) return picked;
    if (!devUserEmail) throw new ProfileError(picked ? 'That profile no longer exists. Choose a profile.' : 'Choose a profile first.', 401, 'no_profile');
    if (devUserId) return devUserId;
    const r = await pool.query(
      `INSERT INTO users (name, email) VALUES ('Dev user', $1)
       ON CONFLICT (lower(email)) WHERE email IS NOT NULL DO UPDATE SET email = EXCLUDED.email RETURNING id`, [devUserEmail]);
    return (devUserId = r.rows[0].id);
  }

  const send = (res, status, body, headers = {}) => {
    const json = typeof body !== 'string';
    res.writeHead(status, { 'content-type': json ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', ...headers });
    res.end(json ? JSON.stringify(body) : body);
  };

  async function readJSON(req) {
    let size = 0; const chunks = [];
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BYTES * 2) { const e = new Error('Request too large'); e.status = 413; throw e; }
      chunks.push(c);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
    catch { const e = new Error('Body must be JSON'); e.status = 400; throw e; }
  }

  function importInput(body) {
    const csv = typeof body.csv === 'string' ? body.csv : '';
    const fileName = String(body.file_name || 'upload.csv').slice(0, 200);
    const missingAsSold = body.missing_as_sold !== false;
    const parsed = parseImport(csv);
    const fileSha = createHash('sha256').update(csv).digest('hex');
    return { csv, fileName, missingAsSold, parsed, fileSha };
  }

  const routes = {
    'GET /api/imports/template.csv': async (req, res) =>
      send(res, 200, TEMPLATE, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="investor_buddy_portfolio_template.csv"', 'cache-control': 'no-store' }),

    'POST /api/imports/preview': async (req, res) => {
      const { parsed, missingAsSold, fileName } = importInput(await readJSON(req));
      if (parsed.errors.length) return send(res, 422, { ok: false, file_name: fileName, errors: parsed.errors, valid_rows: parsed.rows.length });
      const userId = await resolveUser(req);
      const p = await withUser(pool, userId, (c) => plan(c, userId, parsed, { missingAsSold }));
      send(res, 200, { ok: true, file_name: fileName, rows: parsed.rows.length, missing_as_sold: missingAsSold, ...p });
    },

    'POST /api/imports/commit': async (req, res) => {
      const body = await readJSON(req);
      const { parsed, missingAsSold, fileName, fileSha } = importInput(body);
      if (parsed.errors.length) return send(res, 422, { ok: false, errors: parsed.errors });
      if (!body.preview_token) return send(res, 400, { ok: false, error: 'preview_token is required: preview the file first.' });
      const userId = await resolveUser(req);
      try {
        const r = await withUser(pool, userId, (c) => commit(c, userId, parsed, { fileName, fileSha, missingAsSold, previewToken: body.preview_token }));
        send(res, 200, { ok: true, ...r });
      } catch (e) {
        if (e instanceof StaleError) return send(res, 409, { ok: false, error: e.message });
        throw e;
      }
    },

    'GET /api/imports': async (req, res) => {
      const userId = await resolveUser(req);
      const r = await withUser(pool, userId, (c) => c.query(
        `SELECT u.id, u.batch_id, c.broker, u.file_name, u.committed_at, jsonb_array_length(u.parsed_rows) AS rows,
                (SELECT count(*) FROM trades t WHERE t.upload_id = u.id)::int AS trades
           FROM uploads u JOIN broker_connections c ON c.id = u.connection_id
          WHERE u.user_id = $1 ORDER BY u.created_at DESC LIMIT 20`, [userId]));
      send(res, 200, { imports: r.rows });
    },

    'GET /api/holdings': async (req, res) => {
      const userId = await resolveUser(req);
      const r = await withUser(pool, userId, (c) => c.query(
        `SELECT c.broker, i.symbol, i.exchange, i.name, i.currency, h.quantity, h.average_price, h.first_bought_on, h.synced_at
           FROM holdings h JOIN broker_connections c ON c.id = h.connection_id JOIN instruments i ON i.id = h.instrument_id
          WHERE h.user_id = $1 ORDER BY i.currency, i.symbol, c.broker`, [userId]));
      send(res, 200, { holdings: r.rows });
    },
  };

  // ----- profiles -----
  Object.assign(routes, {
    'GET /api/profiles': async (req, res) => {
      const picked = cookieProfile(req);
      const profiles = await listProfiles(pool);
      send(res, 200, { profiles, current: profiles.some((p) => p.id === picked) ? picked : null });
    },
    'POST /api/profiles': async (req, res) => {
      const p = await createProfile(pool, (await readJSON(req)).name);
      send(res, 201, { ok: true, profile: p }, { 'set-cookie': selectCookie(p.id) }); // a new profile is selected
    },
    'POST /api/profiles/select': async (req, res) => {
      const p = await getProfile(pool, (await readJSON(req)).id);
      if (!p) return send(res, 404, { ok: false, error: 'Profile not found.' });
      send(res, 200, { ok: true, profile: p }, { 'set-cookie': selectCookie(p.id) });
    },
    'POST /api/profiles/rename': async (req, res) => {
      const b = await readJSON(req);
      send(res, 200, { ok: true, profile: await renameProfile(pool, b.id, b.name) });
    },
    'POST /api/profiles/delete': async (req, res) => {
      const b = await readJSON(req);
      await deleteProfile(pool, b.id);
      send(res, 200, { ok: true }, cookieProfile(req) === b.id ? { 'set-cookie': clearCookie() } : {});
    },
    'POST /api/profiles/leave': async (req, res) => send(res, 200, { ok: true }, { 'set-cookie': clearCookie() }),
  });

  Object.assign(routes, {
    'GET /api/market/status': async (req, res) => send(res, 200, { configured: tiingo.configured, provider: 'Tiingo (end-of-day)' }),

    'GET /api/market/search': async (req, res) => {
      const q = new URL(req.url, 'http://x').searchParams.get('q') || '';
      send(res, 200, { results: await tiingo.search(q) });
    },

    'POST /api/market/track': async (req, res) => {
      const body = await readJSON(req);
      const userId = await resolveUser(req);
      send(res, 200, { ok: true, ...(await trackTicker(pool, tiingo, userId, body.ticker, { years: body.years })) });
    },

    'POST /api/market/refresh': async (req, res) => {
      const body = await readJSON(req);
      const userId = await resolveUser(req);
      const tickers = body.ticker ? [body.ticker]
        : (await withUser(pool, userId, (c) => trackedForHub(c, userId, { days: 1 }))).map((t) => t.symbol).slice(0, 25);
      const results = [];
      for (const t of tickers) { // sequential: Tiingo's free tier limits requests per hour
        try { results.push({ ok: true, ...(await trackTicker(pool, tiingo, userId, t, { addToHub: false, years: body.years })) }); }
        catch (e) { results.push({ ok: false, symbol: t, error: e.message }); if (e.status === 429) break; }
      }
      send(res, 200, { results });
    },

    'POST /api/market/untrack': async (req, res) => {
      const body = await readJSON(req);
      const userId = await resolveUser(req);
      const n = await withUser(pool, userId, (c) => untrack(c, userId, body.ticker || ''));
      send(res, n ? 200 : 404, n ? { ok: true } : { ok: false, error: 'Not on your Hub.' });
    },

    'GET /api/market/tracked': async (req, res) => {
      const userId = await resolveUser(req);
      send(res, 200, { provider: 'Tiingo', tracked: await withUser(pool, userId, (c) => trackedForHub(c, userId)) });
    },

    // Hub data (holdings, prices, notes) in the shape the web app uses. No mock data.
    'GET /api/hub': async (req, res) => {
      const userId = await resolveUser(req);
      send(res, 200, { ok: true, market_data: tiingo.configured, ...(await withUser(pool, userId, (c) => loadHub(c, userId))) });
    },

    'POST /api/notes': async (req, res) => {
      const body = await readJSON(req);
      const userId = await resolveUser(req);
      send(res, 201, { ok: true, note: await withUser(pool, userId, (c) => createNote(c, userId, body)) });
    },

    // Hub membership: only stocks added explicitly are on the Hub (holdings are not added automatically).
    'POST /api/dashboard/add': async (req, res) => {
      const body = await readJSON(req);
      const userId = await resolveUser(req);
      send(res, 200, { ok: true, ...(await withUser(pool, userId, (c) => addToDashboard(c, userId, body.symbol))) });
    },

    'POST /api/notes/update': async (req, res) => {
      const body = await readJSON(req);
      const userId = await resolveUser(req);
      send(res, 200, { ok: true, note: await withUser(pool, userId, (c) => updateNote(c, userId, body)) });
    },

    'POST /api/notes/delete': async (req, res) => {
      const body = await readJSON(req);
      const userId = await resolveUser(req);
      const n = await withUser(pool, userId, (c) => deleteNote(c, userId, body.id));
      send(res, n ? 200 : 404, n ? { ok: true } : { ok: false, error: 'Note not found.' });
    },
  });

  async function serveStatic(req, res, path) {
    for (const [prefix, dir] of Object.entries(STATIC)) {
      if (!path.startsWith(prefix)) continue;
      const rel = path.slice(prefix.length) || 'index.html';
      const file = normalize(join(dir, rel));
      if (!file.startsWith(dir + sep)) return send(res, 403, 'Forbidden');
      try {
        const data = await readFile(file);
        // no-cache: the browser always checks for a newer page/script (avoids stale pages after an update)
        res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
        return res.end(data);
      } catch { return send(res, 404, 'Not found'); }
    }
    send(res, 404, 'Not found');
  }

  return http.createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    const handler = routes[`${req.method} ${path}`];
    try {
      if (handler) return await handler(req, res);
      if (path.startsWith('/api/')) return send(res, 404, { ok: false, error: 'Not found' });
      if (req.method !== 'GET') return send(res, 405, 'Method not allowed');
      return await serveStatic(req, res, path);
    } catch (e) {
      if (e.status) return send(res, e.status, { ok: false, error: e.message, ...(e instanceof ProfileError && e.code ? { code: e.code } : {}) });
      const setup = explainDbError(e);
      if (setup) { console.error('database:', setup); return send(res, 503, { ok: false, error: setup }); }
      console.error(e);
      send(res, 500, { ok: false, error: 'Internal error' });
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT || 8080);
  const pool = createPool();
  createServer({ pool }).listen(port, async () => {
    console.log(`Investor Buddy API on http://localhost:${port}`);
    console.log(`Database: ${describeTarget()} · Tiingo: ${process.env.TIINGO_API_KEY ? 'key set' : 'not configured (set TIINGO_API_KEY)'}`);
    const problems = await checkDatabase(pool);
    problems.forEach((p) => console.error(`⚠ ${p}`));
    if (!problems.length) console.log('Database OK.');
  });
}
