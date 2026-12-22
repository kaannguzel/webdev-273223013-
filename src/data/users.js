import { all, get } from '../db.js';

export async function findUserByEmail(email) {
  return get('SELECT id, email, password_hash, role FROM users WHERE email = ?', [email]);
}

export async function findUserById(id) {
  return get('SELECT id, email, role FROM users WHERE id = ?', [id]);
}

export const PASSWORD_DISABLED = '!';

export async function findUserByGoogleSubject(subject) {
  return get('SELECT id, email, role FROM users WHERE google_subject = ?', [subject]);
}

export async function findUsersForGoogleEmail(email) {
  return all('SELECT id, email, role, google_subject FROM users WHERE LOWER(email) = ? LIMIT 2', [email]);
}

export async function attachGoogleSubject(id, subject) {
  try {
    return await get(`UPDATE users SET google_subject = ?
      WHERE id = ? AND google_subject IS NULL
        AND NOT EXISTS (SELECT 1 FROM users WHERE google_subject = ?)
      RETURNING id, email, role`, [subject, id, subject]);
  } catch (error) {
    if (error.code === '23505' || error.errcode === 2067) return null;
    throw error;
  }
}

export async function createGoogleUser(email, subject) {
  return get(`INSERT INTO users (email, password_hash, role, google_subject) VALUES (?, ?, 'student', ?)
    ON CONFLICT DO NOTHING RETURNING id, email, role`, [email, PASSWORD_DISABLED, subject]);
}
