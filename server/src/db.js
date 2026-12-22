import pg from 'pg';

// numeric -> string by default; keep it that way (no float rounding) and convert where needed.
export function createPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error('DATABASE_URL is not set');
  const pool = new pg.Pool({ connectionString, max: 10, options: '-c search_path=ib,public' });
  // An idle client losing its connection (DB restart, network blip) must not crash the server.
  pool.on('error', (e) => console.error('postgres pool error:', e.message));
  return pool;
}

/** Run fn(client) in a transaction scoped to one user (row-level security reads app.user_id). */
export async function withUser(pool, userId, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Turn common connection/setup errors into an actionable message (null if not a known setup problem). */
export function explainDbError(e) {
  const m = String((e && e.message) || '');
  if (/client password must be a string/i.test(m) || /password authentication failed/i.test(m) || (e && e.code === '28P01'))
    return 'Database login failed: DATABASE_URL has no password or a wrong one. Use postgres://USER:PASSWORD@HOST:5432/DBNAME '
      + '(URL-encode special characters in the password, e.g. @ → %40), or set PGPASSWORD.';
  if (e && e.code === '28000') return `Database refused the login (${m}). Check the user name in DATABASE_URL.`;
  if (e && e.code === '3D000') return `${m}. Create it first (e.g. createdb investor_buddy) or fix the database name in DATABASE_URL.`;
  if (e && e.code === 'ECONNREFUSED') return 'Cannot reach PostgreSQL at the host/port in DATABASE_URL. Is it running?';
  if (e && e.code === '23514' && /notes/.test(m))
    return 'Database schema is out of date for notes. Run: npm run db:migrate';
  if (e && e.code === '42P01') return 'Database tables are missing. Run: npm run db:init';
  if (e && (e.code === '42703' || e.code === '22P02' && /exchange_code/.test(m)))
    return 'Database schema is out of date. Run: npm run db:migrate';
  return null;
}

/** Startup check: can we connect, and is the schema current? Returns a list of problems (empty = OK). */
export async function checkDatabase(pool) {
  try {
    const cols = await pool.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'ib' AND table_name = 'price_candles'`);
    if (!cols.rows.length) return ['Schema "ib" not found. Run: npm run db:init'];
    const have = new Set(cols.rows.map((r) => r.column_name));
    if (!have.has('source') || !have.has('adj_close'))
      return ['Schema is older than the market-data feature. Run: npm run db:migrate'];
    const old = await pool.query(
      `SELECT 1 FROM pg_constraint WHERE conrelid = 'ib.notes'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%attachment_key%'`);
    if (old.rowCount)
      return ['Notes need a schema update. Run: npm run db:migrate'];
    const intent = await pool.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = 'ib' AND table_name = 'notes' AND column_name = 'intent'`);
    if (!intent.rowCount)
      return ['Notes need a schema update (buy/sell/FYI). Run: npm run db:migrate'];
    const fx = await pool.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = 'ib' AND table_name = 'holdings' AND column_name = 'fx_rate'`);
    if (!fx.rowCount)
      return ['Holdings need a schema update (exchange rate). Run: npm run db:migrate'];
    return [];
  } catch (e) {
    return [explainDbError(e) || e.message];
  }
}

/** Where we connect, without the password (for logs). */
export function describeTarget(connectionString = process.env.DATABASE_URL) {
  const m = String(connectionString || '').match(/^postgres(?:ql)?:\/\/([^/?]*)(\/[^?]*)?(?:\?(.*))?$/);
  if (!m) return '(unparseable DATABASE_URL)';
  const at = m[1].lastIndexOf('@');
  const auth = at >= 0 ? m[1].slice(0, at) : '';
  const hostPort = at >= 0 ? m[1].slice(at + 1) : m[1];
  const [user, pass] = auth ? [auth.split(':')[0], auth.includes(':')] : ['(default user)', false];
  const sock = new URLSearchParams(m[3] || '').get('host');
  return `${decodeURIComponent(user)}${pass ? ':***' : ' (no password)'}@${hostPort || sock || 'localhost'}${m[2] || ''}`;
}
