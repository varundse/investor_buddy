// Load db/schema.sql into DATABASE_URL.  Usage: npm run db:init  [-- --reset]
// --reset drops schema ib first (destroys all data in it).
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { explainDbError, describeTarget } from '../src/db.js';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set. Example:\n  export DATABASE_URL=postgres://USER:PASSWORD@localhost:5432/investor_buddy');
  process.exit(1);
}
console.log(`Database: ${describeTarget(url)}`);
const sql = await readFile(new URL('../../db/schema.sql', import.meta.url), 'utf8');
const client = new pg.Client({ connectionString: url });
try {
  await client.connect();
  const db = (await client.query('SELECT current_database() AS db, current_user AS usr')).rows[0];
  const exists = (await client.query("SELECT 1 FROM pg_namespace WHERE nspname = 'ib'")).rowCount > 0;
  if (exists && !process.argv.includes('--reset')) {
    const n = (await client.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema = 'ib' AND table_type = 'BASE TABLE'")).rows[0].n;
    console.log(`Schema "ib" already exists in database "${db.db}" with ${n} tables. Nothing to do.`);
    console.log('To recreate it (ERASES ALL DATA in ib): npm run db:init -- --reset');
    console.log('If it was created before the market-data feature: psql "$DATABASE_URL" -f ../db/migrations/001_market_data.sql');
  } else {
    if (exists) { await client.query('DROP SCHEMA ib CASCADE'); console.log('Dropped schema "ib".'); }
    await client.query(sql);
    const r = (await client.query(
      `SELECT count(*) FILTER (WHERE table_type = 'BASE TABLE')::int AS tables, count(*) FILTER (WHERE table_type = 'VIEW')::int AS views
         FROM information_schema.tables WHERE table_schema = 'ib'`)).rows[0];
    console.log(`Created schema "ib" in database "${db.db}" as ${db.usr}: ${r.tables} tables, ${r.views} views (expected 23 and 3).`);
    console.log('In psql, list them with:  \\dt ib.*');
  }
} catch (e) {
  console.error(`Failed: ${explainDbError(e) || e.message}`);
  if (/permission denied/i.test(e.message)) console.error('The database user needs permission to create schemas: GRANT CREATE ON DATABASE <db> TO <user>;');
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
