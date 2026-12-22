// Profiles (YouTube-style, no login): each profile is a row in users. The browser keeps the selected
// profile in the ib_profile cookie; every API request runs as that user (row-level security + user_id filters),
// so a profile only ever sees its own holdings, notes, imports and Hub. Market prices are shared.

export const COOKIE = 'ib_profile';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ProfileError extends Error {
  constructor(message, status = 422, code) { super(message); this.status = status; if (code) this.code = code; }
}

export function cookieProfile(req) {
  const m = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  const v = m ? decodeURIComponent(m[1]) : null;
  return v && UUID.test(v) ? v : null;
}
export const selectCookie = (id) => `${COOKIE}=${id}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly`;
export const clearCookie = () => `${COOKIE}=; Path=/; Max-Age=0; SameSite=Lax; HttpOnly`;

function cleanName(raw) {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!name) throw new ProfileError('Enter a name for the profile.');
  if (name.length > 40) throw new ProfileError('Profile names can be at most 40 characters.');
  return name;
}

export async function getProfile(pool, id) {
  if (!id || !UUID.test(id)) return null;
  return (await pool.query('SELECT id, name, created_at FROM users WHERE id = $1', [id])).rows[0] || null;
}

/** Names only: profiles never expose each other's data. */
export async function listProfiles(pool) {
  return (await pool.query('SELECT id, name, created_at FROM users ORDER BY created_at, name')).rows;
}

async function assertUniqueName(pool, name, exceptId = null) {
  const dup = await pool.query('SELECT 1 FROM users WHERE lower(name) = lower($1) AND ($2::uuid IS NULL OR id <> $2)', [name, exceptId]);
  if (dup.rowCount) throw new ProfileError(`There is already a profile called “${name}”.`, 409);
}

export async function createProfile(pool, rawName) {
  const name = cleanName(rawName);
  await assertUniqueName(pool, name);
  const count = (await pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
  if (count >= 50) throw new ProfileError('Up to 50 profiles are supported.', 422);
  return (await pool.query('INSERT INTO users (name) VALUES ($1) RETURNING id, name, created_at', [name])).rows[0];
}

export async function renameProfile(pool, id, rawName) {
  const name = cleanName(rawName);
  if (!(await getProfile(pool, id))) throw new ProfileError('Profile not found.', 404);
  await assertUniqueName(pool, name, id);
  return (await pool.query('UPDATE users SET name = $2, updated_at = now() WHERE id = $1 RETURNING id, name, created_at', [id, name])).rows[0];
}

/** Deletes the profile and everything it owns (all user tables cascade from users). */
export async function deleteProfile(pool, id) {
  if (!id || !UUID.test(id)) throw new ProfileError('Profile not found.', 404);
  const r = await pool.query('DELETE FROM users WHERE id = $1', [id]);
  if (!r.rowCount) throw new ProfileError('Profile not found.', 404);
}
