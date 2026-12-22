// Apply db/migrations/*.sql in order to DATABASE_URL. Every migration is idempotent, so re-running is safe
// and keeps your data.  Usage: npm run db:migrate
import { readFile, readdir } from 'node:fs/promises';
import pg from 'pg';
import { explainDbError, describeTarget } from '../src/db.js';

const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set.'); process.exit(1); }
console.log(`Database: ${describeTarget(url)}`);
const dir = new URL('../../db/migrations/', import.meta.url);
const files = (await readdir(dir)).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
const client = new pg.Client({ connectionString: url });
try {
  await client.connect();
  if (!(await client.query("SELECT 1 FROM pg_namespace WHERE nspname = 'ib'")).rowCount) {
    console.error('Schema "ib" not found. Run npm run db:init first (it already includes every migration).');
    process.exitCode = 1;
  } else {
    for (const f of files) { await client.query(await readFile(new URL(f, dir), 'utf8')); console.log(`✓ ${f}`); }
    console.log('Schema is up to date.');
  }
} catch (e) {
  console.error(`Failed: ${explainDbError(e) || e.message}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
