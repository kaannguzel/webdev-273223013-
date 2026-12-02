import crypto from 'node:crypto';
import { findUserByEmail, findUserById } from '../data/users.js';
import { dbCreateSession, dbGetSessionUser, dbDeleteSession } from '../data/sessions.js';

export function authenticateUser(email, password) {
  const user = findUserByEmail(email);
  if (!user) {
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

export function getUserById(id) {
  return findUserById(id);
}

export function createSessionForUser(user) {
  const sessionId = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  dbCreateSession(sessionId, user.id, expiresAt);
  return sessionId;
}

export function validateSession(sessionId) {
  if (!sessionId) {
    return null;
  }
  return dbGetSessionUser(sessionId);
}

export function destroySession(sessionId) {
  if (sessionId) {
    dbDeleteSession(sessionId);
  }
}
