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
