import { get, run } from '../db.js';

export async function saveGoogleAttempt(state, binding, now, expiresAt) {
  await run('DELETE FROM google_sign_in_attempts WHERE expires_at <= ?', [now]);
  await run('INSERT INTO google_sign_in_attempts (state, browser_binding, expires_at) VALUES (?, ?, ?)',
    [state, binding, expiresAt]);
}

export async function consumeGoogleAttempt(state, binding, now) {
  return get(`DELETE FROM google_sign_in_attempts
    WHERE state = ? AND browser_binding = ? AND expires_at > ? RETURNING state`, [state, binding, now]);
}
