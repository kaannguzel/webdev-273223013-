import crypto from 'node:crypto';
import { findUserByEmail, findUserById, PASSWORD_DISABLED } from '../data/users.js';
import { dbCreateSession, dbGetSessionUser, dbDeleteSession } from '../data/sessions.js';

export async function authenticateUser(email, password) {
  const user = await findUserByEmail(email);
  if (!user || user.password_hash === PASSWORD_DISABLED) {
    return null;
  }

  const [salt, storedHash] = user.password_hash.split(':');
  const testHash = crypto.scryptSync(password, salt, 64).toString('hex');

  const match = crypto.timingSafeEqual(
    Buffer.from(storedHash, 'hex'),
    Buffer.from(testHash, 'hex')
  );

  if (!match) {
    return null;
  }

  return {
    id: user.id,
    email: user.email,
    role: user.role,
  };
}

export async function getUserById(id) {
  return findUserById(id);
}

export async function createSessionForUser(user, sessionId = crypto.randomBytes(32).toString('hex')) {
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  await dbCreateSession(sessionId, user.id, expiresAt);
  return sessionId;
}

export async function validateSession(sessionId) {
  if (!sessionId) {
    return null;
  }
  return dbGetSessionUser(sessionId);
}

export async function destroySession(sessionId) {
  if (sessionId) {
    await dbDeleteSession(sessionId);
  }
}
