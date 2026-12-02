import { getDb } from '../db.js';

export function dbCreateSession(id, user_id, expires_at) {
  const db = getDb();
  const stmt = db.prepare('INSERT OR REPLACE INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)');
  stmt.run(id, user_id, expires_at);
}

export function dbGetSessionUser(id) {
  const db = getDb();
  const stmt = db.prepare(`
    SELECT u.id, u.email, u.role, s.expires_at
    FROM sessions s
    JOIN users u ON s.user_id = u.id
    WHERE s.id = ?
  `);
  const row = stmt.get(id);
  if (!row) {
    return null;
  }

  const expiresAt = new Date(row.expires_at);
  if (isNaN(expiresAt.getTime()) || expiresAt <= new Date()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    role: row.role,
  };
}

export function dbDeleteSession(id) {
  const db = getDb();
  const stmt = db.prepare('DELETE FROM sessions WHERE id = ?');
  stmt.run(id);
}
