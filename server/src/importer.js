// Portfolio import: diff a validated CSV against the database and apply it.
//
// Rules (same as the Vested upload in the UI mock):
//   * Each broker in the file is a full snapshot of that broker's holdings.
//   * New stock          -> BUY of the whole quantity at the file's average price.
//   * More shares        -> BUY of the difference at the implied price
//                           (new_qty·new_avg − old_qty·old_avg) / Δqty   (estimate).
//   * Fewer shares       -> SELL of the difference, priced from the latest quote (estimate).
//   * Missing from file  -> SELL of everything (unless missing_as_sold = false: lot kept).
//   * Same quantity, different average -> lot updated, no trade (e.g. a corporate action).
//   * The first import for a broker is a baseline: trades are recorded, but no
//     "why did you buy?" prompts (sync_events) are raised for the existing portfolio.
//   Every trade is source = 'upload_inferred' and linked to the uploads row.

import { createHash } from 'node:crypto';
import { currencyFor } from './csv.js';

const Q = 1e6; // quantity precision
const qi = (n) => Math.round(Number(n) * Q); // integer micro-shares, for exact comparison
const qs = (i) => (i / Q).toFixed(6);
const ps = (n) => (Math.round(Number(n) * 1e4) / 1e4).toFixed(4);

async function loadState(client, userId, brokers, { lock = false } = {}) {
  const conns = await client.query(
    `SELECT id, broker, method, status FROM broker_connections WHERE user_id = $1 AND broker = ANY($2::broker[]) ${lock ? 'FOR UPDATE' : ''}`,
    [userId, brokers]);
  const lots = await client.query(
    `SELECT h.id, c.broker, i.id AS instrument_id, i.symbol, i.exchange::text AS exchange, h.quantity, h.average_price, h.fx_rate, h.first_bought_on, q.ltp
       FROM holdings h
       JOIN broker_connections c ON c.id = h.connection_id
       JOIN instruments i ON i.id = h.instrument_id
       LEFT JOIN quotes q ON q.instrument_id = i.id
      WHERE h.user_id = $1 AND c.broker = ANY($2::broker[])
      ORDER BY c.broker, i.exchange, i.symbol ${lock ? 'FOR UPDATE OF h' : ''}`,
    [userId, brokers]);
  return { conns: conns.rows, lots: lots.rows };
}

async function quotesFor(client, rows) {
  if (!rows.length) return new Map();
  const r = await client.query(
    `SELECT i.symbol, i.exchange::text AS exchange, i.name, q.ltp
       FROM instruments i LEFT JOIN quotes q ON q.instrument_id = i.id
      WHERE (i.exchange::text, i.symbol) IN (SELECT * FROM unnest($1::text[], $2::text[]))`,
    [rows.map((x) => x.exchange), rows.map((x) => x.symbol)]);
  return new Map(r.rows.map((x) => [`${x.exchange}|${x.symbol}`, x]));
}

/** Compute the per-broker changes. Pure read; safe to call for preview. */
export async function plan(client, userId, parsed, { missingAsSold = true, lock = false } = {}) {
  const { conns, lots } = await loadState(client, userId, parsed.brokers, { lock });
  const known = await quotesFor(client, parsed.rows);
  const brokers = parsed.brokers.map((broker) => {
    const conn = conns.find((c) => c.broker === broker) || null;
    const old = lots.filter((l) => l.broker === broker);
    const baseline = old.length === 0;
    const incoming = parsed.rows.filter((r) => r.broker === broker);
    const changes = [];

    for (const r of incoming) {
      const key = `${r.exchange}|${r.symbol}`;
      const lot = old.find((l) => `${l.exchange}|${l.symbol}` === key);
      const inst = known.get(key);
      const base = { symbol: r.symbol, exchange: r.exchange, currency: currencyFor(r.exchange), line: r.line,
        new_instrument: !inst, old_quantity: lot ? Number(lot.quantity) : 0, old_average: lot ? Number(lot.average_price) : null,
        new_quantity: r.quantity, new_average: r.average_price, exchange_rate: r.exchange_rate,
        old_exchange_rate: lot && lot.fx_rate != null ? Number(lot.fx_rate) : null };
      if (!lot) {
        changes.push({ ...base, change: 'new', trade: { side: 'BUY', quantity: r.quantity, price: r.average_price, estimate: false, on: r.first_bought_on } });
        continue;
      }
      const dq = qi(r.quantity) - qi(lot.quantity);
      if (dq > 0) {
        const implied = (r.quantity * r.average_price - Number(lot.quantity) * Number(lot.average_price)) / (dq / Q);
        const price = Number.isFinite(implied) && implied > 0 ? implied : r.average_price;
        changes.push({ ...base, change: 'more', trade: { side: 'BUY', quantity: dq / Q, price, estimate: true, on: null } });
      } else if (dq < 0) {
        const price = lot.ltp != null ? Number(lot.ltp) : Number(lot.average_price);
        changes.push({ ...base, change: 'fewer', trade: { side: 'SELL', quantity: -dq / Q, price, estimate: true, on: null } });
      } else if (ps(lot.average_price) !== ps(r.average_price)) {
        changes.push({ ...base, change: 'average_changed', trade: null });
      } else {
        changes.push({ ...base, change: 'unchanged', trade: null });
      }
    }
    for (const lot of old) {
      if (incoming.some((r) => r.exchange === lot.exchange && r.symbol === lot.symbol)) continue;
      const base = { symbol: lot.symbol, exchange: lot.exchange, currency: currencyFor(lot.exchange), line: null, new_instrument: false,
        old_quantity: Number(lot.quantity), old_average: Number(lot.average_price), new_quantity: missingAsSold ? 0 : Number(lot.quantity), new_average: null };
      changes.push(missingAsSold
        ? { ...base, change: 'sold', trade: { side: 'SELL', quantity: Number(lot.quantity), price: lot.ltp != null ? Number(lot.ltp) : Number(lot.average_price), estimate: true, on: null } }
        : { ...base, change: 'kept', trade: null });
    }
    const count = (k) => changes.filter((c) => c.change === k).length;
    return { broker, connection_id: conn && conn.id, creates_connection: !conn, baseline, changes,
      summary: { new: count('new'), more: count('more'), fewer: count('fewer'), sold: count('sold'), kept: count('kept'),
                 average_changed: count('average_changed'), unchanged: count('unchanged') } };
  });

  // Token binds the confirmation to exactly this file + this database state.
  const token = createHash('sha256').update(JSON.stringify({ missingAsSold, rows: parsed.rows, lots: lots.map((l) => [l.id, qs(qi(l.quantity)), ps(l.average_price), l.fx_rate == null ? null : Number(l.fx_rate)]) })).digest('hex').slice(0, 32);
  return { brokers, preview_token: token };
}

export class StaleError extends Error {}

/** Apply the import in the caller's transaction. Throws StaleError if the DB changed since the preview. */
export async function commit(client, userId, parsed, { fileName, fileSha, missingAsSold = true, previewToken }) {
  const p = await plan(client, userId, parsed, { missingAsSold, lock: true });
  if (previewToken && previewToken !== p.preview_token) throw new StaleError('Holdings changed since the preview. Preview the file again.');
  const tz = (await client.query('SELECT time_zone FROM users WHERE id = $1', [userId])).rows[0].time_zone;
  const batchId = (await client.query('SELECT gen_random_uuid() AS id')).rows[0].id;
  const result = { batch_id: batchId, brokers: [] };

  for (const b of p.brokers) {
    let connId = b.connection_id;
    if (!connId) {
      connId = (await client.query(
        `INSERT INTO broker_connections (user_id, broker, method, status, stale_after_days, last_synced_at)
         VALUES ($1, $2, 'manual_upload', 'connected', 14, now()) RETURNING id`, [userId, b.broker])).rows[0].id;
    } else {
      await client.query(
        `UPDATE broker_connections SET last_synced_at = now(),
                status = CASE WHEN method = 'manual_upload' THEN 'connected'::connection_status ELSE status END
          WHERE id = $1`, [connId]);
    }
    const rows = parsed.rows.filter((r) => r.broker === b.broker);
    const uploadId = (await client.query(
      `INSERT INTO uploads (batch_id, user_id, connection_id, file_name, file_sha256, parsed_rows, missing_as_sold, diff, status, committed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'committed', now()) RETURNING id`,
      [batchId, userId, connId, fileName, fileSha, JSON.stringify(rows), missingAsSold, JSON.stringify(b.changes)])).rows[0].id;

    let trades = 0, prompts = 0;
    for (const c of b.changes) {
      const instId = (await client.query(
        `INSERT INTO instruments (symbol, exchange, name, currency) VALUES ($1, $2, $3, $4)
         ON CONFLICT (exchange, symbol) DO UPDATE SET symbol = EXCLUDED.symbol RETURNING id`,
        [c.symbol, c.exchange, (rows.find((r) => r.symbol === c.symbol && r.exchange === c.exchange) || {}).name || c.symbol, c.currency])).rows[0].id;
      const row = rows.find((r) => r.symbol === c.symbol && r.exchange === c.exchange);

      if (c.change === 'new') {
        await client.query(
          `INSERT INTO holdings (user_id, connection_id, instrument_id, quantity, average_price, fx_rate, first_bought_on, synced_at)
           VALUES ($1, $2, $3, $4, $5, $8, COALESCE(($6::date + time '12:00') AT TIME ZONE $7, now()), now())`,
          [userId, connId, instId, qs(qi(row.quantity)), ps(row.average_price), row.first_bought_on, tz, row.exchange_rate]);
      } else if (['more', 'fewer', 'average_changed', 'unchanged'].includes(c.change)) {
        await client.query(
          `UPDATE holdings SET quantity = $1, average_price = $2, fx_rate = $7, synced_at = now(),
                  first_bought_on = COALESCE(($3::date + time '12:00') AT TIME ZONE $4, first_bought_on)
            WHERE connection_id = $5 AND instrument_id = $6`,
          [qs(qi(row.quantity)), ps(row.average_price), row.first_bought_on, tz, connId, instId, row.exchange_rate]);
      } else if (c.change === 'sold') {
        await client.query('DELETE FROM holdings WHERE connection_id = $1 AND instrument_id = $2', [connId, instId]);
      } else if (c.change === 'kept') {
        await client.query('UPDATE holdings SET synced_at = now() WHERE connection_id = $1 AND instrument_id = $2', [connId, instId]);
      }

      if (!c.trade) continue;
      const t = c.trade;
      const tradeId = (await client.query(
        `INSERT INTO trades (user_id, connection_id, instrument_id, side, quantity, price, executed_at, source, upload_id, price_is_estimate)
         VALUES ($1, $2, $3, $4, $5, $6, COALESCE(($7::date + time '12:00') AT TIME ZONE $8, now()), 'upload_inferred', $9, $10) RETURNING id`,
        [userId, connId, instId, t.side, qs(qi(t.quantity)), ps(t.price), t.on, tz, uploadId, t.estimate])).rows[0].id;
      trades++;
      if (!b.baseline) {
        await client.query(
          `INSERT INTO sync_events (user_id, connection_id, instrument_id, type, quantity, price, source, trade_id, upload_id)
           VALUES ($1, $2, $3, $4, $5, $6, 'upload', $7, $8)`,
          [userId, connId, instId, t.side, qs(qi(t.quantity)), ps(t.price), tradeId, uploadId]);
        prompts++;
      }
    }
    result.brokers.push({ broker: b.broker, upload_id: uploadId, baseline: b.baseline, created_connection: b.creates_connection, summary: b.summary, trades, prompts });
  }
  return result;
}
