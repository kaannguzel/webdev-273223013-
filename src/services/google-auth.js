import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import { consumeGoogleAttempt, saveGoogleAttempt } from '../data/google-auth.js';
import {
  attachGoogleSubject, createGoogleUser, findUserByGoogleSubject, findUsersForGoogleEmail,
} from '../data/users.js';

export const GOOGLE_CALLBACK_PATH = '/api/auth/google/callback';
export const GOOGLE_ATTEMPT_TTL = 10 * 60 * 1000;
const TOKEN_TIMEOUT = 6000;
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_KEYS_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/certs';

export function googleConfig(env) {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, PUBLIC_BASE_URL: baseUrl } = env;
  if (!clientId && !clientSecret) return null;
  if (!clientId || !clientSecret || !baseUrl) {
    throw new Error('Google sign-in requires GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and PUBLIC_BASE_URL.');
  }

  let origin;
  try {
    origin = new URL(baseUrl);
  } catch {
    throw new Error('PUBLIC_BASE_URL must be an origin such as https://app.example.org.');
  }
  const localHttp = env.NODE_ENV !== 'production' && origin.protocol === 'http:'
    && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if ((origin.protocol !== 'https:' && !localHttp) || origin.username || origin.password
      || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('PUBLIC_BASE_URL must be an HTTPS origin or a local HTTP origin for development.');
  }

  return { clientId, clientSecret, redirectUri: origin.origin + GOOGLE_CALLBACK_PATH, secure: !localHttp };
}

function digest(value) {
  return createHash('sha256').update(value).digest('base64url');
}

function browserBinding(verifier, sessionId) {
  return digest(JSON.stringify([verifier, sessionId]));
}

function googleNonce(verifier) {
  return digest(`google-nonce:${verifier}`);
}

export async function startGoogleSignIn(config, sessionId) {
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const now = Date.now();
  await saveGoogleAttempt(state, browserBinding(verifier, sessionId), now, now + GOOGLE_ATTEMPT_TTL);
  const authorizationUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authorizationUrl.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: 'openid email',
    state,
    nonce: googleNonce(verifier),
    code_challenge: digest(verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();
  return { authorizationUrl: authorizationUrl.toString(), verifier };
}

function signInError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

async function googleProfile(code, verifier, config, client) {
  const signal = AbortSignal.timeout(TOKEN_TIMEOUT);
  try {
    const token = await client(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      redirect: 'error',
      signal,
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
      }),
    });
    if (!token.ok) throw new Error('Google token exchange failed');
    const { id_token: idToken } = await token.json();
    const [headerPart, claimsPart, signature] = idToken.split('.');
    if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(idToken)) throw new Error('Malformed Google ID token');
    const header = JSON.parse(Buffer.from(headerPart, 'base64url'));
    if (header.alg !== 'RS256') throw new Error('Unsupported Google ID token algorithm');

    const keyResponse = await client(GOOGLE_KEYS_ENDPOINT, { redirect: 'error', signal });
    if (!keyResponse.ok) throw new Error('Google verification keys unavailable');
    const { keys } = await keyResponse.json();
    const jwk = keys.find(key => key.kid === header.kid);
    if (!jwk || !verify('RSA-SHA256', Buffer.from(`${headerPart}.${claimsPart}`),
      createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(signature, 'base64url'))) {
      throw new Error('Invalid Google ID token signature');
    }

    const claims = JSON.parse(Buffer.from(claimsPart, 'base64url'));
    if (!['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss)
        || claims.aud !== config.clientId
        || (claims.azp !== undefined && claims.azp !== config.clientId)
        || !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000
        || claims.nonce !== googleNonce(verifier)) {
      throw new Error('Invalid Google ID token claims');
    }
    return claims;
  } catch {
    throw signInError('Google sign-in is unavailable. Try again or sign in with your password.');
  }
}

async function findOrLinkGoogleUser(profile, currentUser) {
  const { sub, email, email_verified: verified, hd: hostedDomain } = profile;
  if (verified !== true || typeof sub !== 'string' || !sub || sub.length > 255
      || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(email) || email.length > 254) {
    throw signInError('Google must provide a verified email address.');
  }
  const normalizedEmail = email.toLowerCase();
  const linked = await findUserByGoogleSubject(sub);
  if (linked) {
    if (currentUser && currentUser.id !== linked.id) {
      throw signInError('This Google account is already linked to a different account.');
    }
    return linked;
  }

  const matches = await findUsersForGoogleEmail(normalizedEmail);
  if (matches.length > 1) throw signInError('More than one local account uses that email. Contact lab staff.');
  const [existing] = matches;
  if (currentUser && currentUser.id !== existing?.id) {
    throw signInError('Choose a Google account with the same email as your local account.');
  }
  if (existing) {
    if (existing.google_subject) throw signInError('This account is already linked to another Google account.');

    // A verified Google address at a third-party mail host may no longer be controlled by that Google user.
    const domain = normalizedEmail.split('@')[1];
    const googleControlsEmail = domain === 'gmail.com' || domain === hostedDomain;
    if (!currentUser && !googleControlsEmail) {
      throw signInError('Sign in with your password, then choose Link Google account from your dashboard.');
    }
    const updated = await attachGoogleSubject(existing.id, sub);
    if (updated) return updated;
  } else {
    const created = await createGoogleUser(normalizedEmail, sub);
    if (created) return created;
  }

  // A concurrent request may have completed the same link or registration.
  const winner = await findUserByGoogleSubject(sub);
  if (winner && winner.email.toLowerCase() === normalizedEmail) return winner;
  throw signInError('The account changed during sign-in. Please start again.');
}

export async function finishGoogleSignIn({ state, verifier, code, sessionId, currentUser, config }, client = fetch) {
  const isRandomToken = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
  if (!isRandomToken(state) || !isRandomToken(verifier)
      || !await consumeGoogleAttempt(state, browserBinding(verifier, sessionId), Date.now())) {
    throw signInError('This Google sign-in request expired or is invalid. Please start again.');
  }
  if (typeof code !== 'string' || !code) {
    throw signInError('Google sign-in was canceled. Please try again or sign in with your password.');
  }

  return findOrLinkGoogleUser(await googleProfile(code, verifier, config, client), currentUser);
}
