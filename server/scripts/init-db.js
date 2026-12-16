// Load db/schema.sql into DATABASE_URL.  Usage: npm run db:init  [-- --reset]
// --reset drops schema ib first (destroys all data in it).
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set'); process.exit(1); }
const sql = await readFile(new URL('../../db/schema.sql', import.meta.url), 'utf8');
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  if (process.argv.includes('--reset')) await client.query('DROP SCHEMA IF EXISTS ib CASCADE');
  await client.query(sql);
  console.log('Schema ib loaded.');
} finally {
  await client.end();
}
