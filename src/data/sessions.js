import { get, all, run, isPostgres } from '../db.js';

export async function dbCreateSession(id, user_id, expires_at) {
  if (isPostgres()) {
    await run(
      'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET user_id = EXCLUDED.user_id, expires_at = EXCLUDED.expires_at',
      [id, user_id, expires_at]
    );
  } else {
    await run('INSERT OR REPLACE INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)', [id, user_id, expires_at]);
  }
}

export async function dbGetSessionUser(id) {
  const row = await get(`
    SELECT u.id, u.email, u.role, s.expires_at
    FROM sessions s
    JOIN users u ON s.user_id = u.id
    WHERE s.id = ?
  `, [id]);

  if (!row) {
    return null;
  }

  const expiresAt = new Date(row.expires_at);
  if (isNaN(expiresAt.getTime()) || expiresAt <= new Date()) {
    await run('DELETE FROM sessions WHERE id = ?', [id]);
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    role: row.role,
  };
}

export async function dbDeleteSession(id) {
  await run('DELETE FROM sessions WHERE id = ?', [id]);
}
