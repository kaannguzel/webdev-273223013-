import { get } from '../db.js';

export async function findUserByEmail(email) {
  return get('SELECT id, email, password_hash, role FROM users WHERE email = ?', [email]);
}

export async function findUserById(id) {
  return get('SELECT id, email, role FROM users WHERE id = ?', [id]);
}
