import express from 'express';
import crypto from 'node:crypto';
import { initDb } from './db.js';
import { authenticateUser, createSessionForUser, validateSession, destroySession } from './services/auth.js';
import { getLabsAndWorkstations, getAvailableWorkstations, createLab, createWorkstation } from './services/labs.js';
import { createBooking, cancelBooking, getBookings } from './services/bookings.js';
import { checkDatabaseHealth } from './services/health.js';
import { suggestAvailableBooking } from './services/model.js';
import { fileURLToPath } from 'node:url';
import { errorPage, loginPage, workstationsPage } from './views.js';
import {
  finishGoogleSignIn, GOOGLE_ATTEMPT_TTL, GOOGLE_CALLBACK_PATH, googleConfig, startGoogleSignIn,
} from './services/google-auth.js';

export function validateEnv() {
  if (process.env.PORT !== undefined && !/^[1-9]\d{0,4}$/.test(process.env.PORT)) {
    throw new Error('PORT must be an integer from 1 to 65535');
  }
  if (Number(process.env.PORT) > 65535) {
    throw new Error('PORT must be an integer from 1 to 65535');
  }
  if (!process.env.SESSION_SECRET) {
    throw new Error('Missing required environment variable: SESSION_SECRET');
  }
  if (process.env.NODE_ENV === 'production' && process.env.SESSION_SECRET.length < 32) {
    throw new Error('SESSION_SECRET must have at least 32 characters in production.');
  }
}

validateEnv();
const google = googleConfig(process.env);
const siteOrigin = google && new URL(google.redirectUri).origin;
const browserCookie = {
  path: '/',
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production' || Boolean(google?.secure),
};
const googleCookie = { ...browserCookie, path: '/api/auth/google' };

try {
  await initDb();
} catch (error) {
  console.error('Database initialization failed.', { code: error.code });
  process.exit(1);
}

const app = express();
export { app };

app.disable('x-powered-by');
app.use('/assets', express.static(fileURLToPath(new URL('./public/', import.meta.url))));
app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

export function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function acceptsJson(req) {
  return req.is('application/json') || req.headers.accept?.includes('application/json')
    || req.path.startsWith('/bookings') || req.path === '/health' || req.path === '/suggestions';
}

const bookingErrorStatuses = new Map([
  ['BOOKING_UNAUTHENTICATED', 401],
  ['BOOKING_FORBIDDEN', 403],
  ['BOOKING_NOT_FOUND', 404],
  ['BOOKING_CONFLICT', 409],
  ['BOOKING_INVALID_START', 422],
  ['BOOKING_INVALID_END', 422],
]);

export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  const statusValue = bookingErrorStatuses.get(err.code) ?? Number(err.status || err.statusCode || 500);
  const status = Number.isInteger(statusValue) && statusValue >= 400 && statusValue <= 599
    ? statusValue : 500;
  const message = err.type === 'entity.parse.failed' ? 'The request contains invalid JSON.'
    : status < 500 ? err.message : 'Internal Server Error';

  if (status >= 500) {
    // The error message, cause and request body can contain connection strings or credentials.
    console.error('Request failed', { method: req.method, route: req.route?.path, status,
      code: /^[A-Z0-9_]{1,32}$/.test(err.code) ? err.code : undefined });
  }

  if (acceptsJson(req)) return res.status(status).json({ error: message });
  return res.status(status).send(errorPage(`Error ${status}`, message));
}

// GET /health (unauthenticated, registered before session/auth middleware)
app.get('/health', asyncHandler(async (req, res) => {
  const health = await checkDatabaseHealth();
  if (health.ok) {
    return res.status(200).json({ status: 'ok', database: 'connected' });
  } else {
    return res.status(503).json({ status: 'error', database: 'unavailable' });
  }
}));

export function signSessionId(sessionId) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error('Missing required environment variable: SESSION_SECRET');
  }
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(sessionId);
  return `${sessionId}.${hmac.digest('hex')}`;
}

export function unsignSessionId(signedValue) {
  const secret = process.env.SESSION_SECRET;
  if (!secret || !signedValue || typeof signedValue !== 'string') {
    return null;
  }
  const lastDot = signedValue.lastIndexOf('.');
  if (lastDot < 1) return null;
  const sessionId = signedValue.slice(0, lastDot);
  const signature = signedValue.slice(lastDot + 1);
  if (!/^[a-f0-9]{64}$/.test(signature)) return null;

  const expected = crypto.createHmac('sha256', secret).update(sessionId).digest();
  return crypto.timingSafeEqual(Buffer.from(signature, 'hex'), expected) ? sessionId : null;
}

// Database-backed sessions interface for test and server compatibility
export const sessions = {
  async set(sessionId, user) {
    await createSessionForUser(user, sessionId);
  },
  async get(sessionId) {
    return validateSession(sessionId);
  },
  async has(sessionId) {
    return (await validateSession(sessionId)) !== null;
  },
  async delete(sessionId) {
    await destroySession(sessionId);
  }
};

app.use(asyncHandler(async (req, res, next) => {
  const cookies = new Map();
  for (const part of (req.get('Cookie') || '').split(';')) {
    const [key, value] = part.trim().split('=', 2);
    if (cookies.has(key)) cookies.set(key, undefined);
    else cookies.set(key, value);
  }
  req.cookies = cookies;

  const sessionId = unsignSessionId(cookies.get('sessionId'));
  if (sessionId) {
    req.user = await validateSession(sessionId);
    if (req.user) req.sessionId = sessionId;
  }
  next();
}));

// SameSite protects the cookie. Fetch Metadata and the Origin header also
// prevent cross-site browser submissions to sign-in and write routes.
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const fetchSite = req.get('Sec-Fetch-Site');
  const origin = req.get('Origin');
  const expected = siteOrigin || `${req.protocol}://${req.get('Host')}`;
  if (fetchSite === 'cross-site' || fetchSite === 'same-site'
      || (origin && origin !== expected && fetchSite !== 'same-origin')) {
    return res.status(403).send(errorPage('Request blocked', 'Open the application and try that action again.'));
  }
  next();
});

async function establishSession(req, res, user) {
  const sessionId = await createSessionForUser(user);
  await destroySession(req.sessionId);
  res.cookie('sessionId', signSessionId(sessionId), { ...browserCookie, maxAge: 24 * 60 * 60 * 1000 });
  res.redirect('/workstations');
}

// Local password sign-in
app.get('/login', (req, res) => {
  res.send(loginPage({ google: Boolean(google) }));
});

app.post('/login', asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const user = typeof email === 'string' && typeof password === 'string'
    ? await authenticateUser(email, password) : null;

  if (!user) {
    return res.status(401).send(loginPage({ message: 'Invalid email or password.', google: Boolean(google) }));
  }

  return establishSession(req, res, user);
}));

app.post('/logout', asyncHandler(async (req, res) => {
  await destroySession(req.sessionId);
  res.clearCookie('sessionId', browserCookie);
  res.clearCookie('googleVerifier', googleCookie);
  res.redirect(303, '/login');
}));

if (google) {
  app.post('/api/auth/google', asyncHandler(async (req, res) => {
    const { authorizationUrl, verifier } = await startGoogleSignIn(google, req.sessionId);
    res.cookie('googleVerifier', verifier, { ...googleCookie, maxAge: GOOGLE_ATTEMPT_TTL });
    res.redirect(303, authorizationUrl);
  }));

  app.get(GOOGLE_CALLBACK_PATH, asyncHandler(async (req, res) => {
    res.clearCookie('googleVerifier', googleCookie);
    let user;
    try {
      user = await finishGoogleSignIn({
        config: google,
        state: req.query.state,
        verifier: req.cookies.get('googleVerifier'),
        code: req.query.error ? undefined : req.query.code,
        sessionId: req.sessionId,
        currentUser: req.user,
      });
    } catch (error) {
      if (error.status !== 400) throw error;
      return res.status(400).send(loginPage({ message: error.message, google: true }));
    }
    return establishSession(req, res, user);
  }));
}

// GET /workstations (AC-9: redirect to login if not signed in)
app.get('/workstations', asyncHandler(async (req, res) => {
  if (!req.user) return res.redirect('/login');

  const day = req.query.day;
  const labs = await getAvailableWorkstations({ day });
  const bookings = await getBookings(req.user);
  const allLabs = req.user.role === 'staff' ? await getLabsAndWorkstations() : [];

  res.send(workstationsPage({
    day: day || '', user: req.user, labs, allLabs, bookings, google: Boolean(google),
  }));
}));

// POST /labs and /workstations (AC-7)
app.post('/labs', asyncHandler(async (req, res) => {
  const lab = await createLab(req.body.name, req.user);
  if (req.is('application/json')) return res.status(201).json(lab);
  res.redirect('/workstations');
}));

app.post('/workstations', asyncHandler(async (req, res) => {
  const ws = await createWorkstation(req.body, req.user);
  if (req.is('application/json')) return res.status(201).json(ws);
  res.redirect('/workstations');
}));

app.post('/bookings', asyncHandler(async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });

  const { workstation_id, start_time, end_time } = req.body;
  const booking = await createBooking({
    workstation_id, user_id: req.user.id, start_time, end_time,
  });
  res.status(201).json(booking);
}));

app.delete('/bookings/:id', asyncHandler(async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });

  await cancelBooking(parseInt(req.params.id, 10), req.user);
  res.status(204).send();
}));

app.post('/suggestions', asyncHandler(async (req, res) => {
  const suggestion = await suggestAvailableBooking(req.body, req.user);
  res.json(suggestion);
}));

app.get('/', (req, res) => res.redirect('/workstations'));

if (process.env.NODE_ENV === 'test') {
  app.get('/error-trigger', asyncHandler(async () => {
    throw new Error('Simulated database error with a credential: secretpassword on neon.tech');
  }));
}

app.use((req, res) => {
  if (acceptsJson(req)) return res.status(404).json({ error: 'Page not found.' });
  res.status(404).send(errorPage('Page not found', 'Check the address or go back to the home page.'));
});
app.use(errorHandler);

const PORT = Number(process.env.PORT || 3000);
if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on port ${PORT}`);
  });
}
