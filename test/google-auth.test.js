import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';

process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
process.env.SESSION_SECRET = 'fixture-session-value';
process.env.GOOGLE_CLIENT_ID = 'fixture-client-id';
process.env.GOOGLE_CLIENT_SECRET = 'fixture-client-secret';
process.env.PUBLIC_BASE_URL = 'https://booking.example.invalid';

const localFetch = globalThis.fetch;
const { app, signSessionId, unsignSessionId } = await import('../src/server.js');
const { getDb } = await import('../src/db.js');
const { authenticateUser, validateSession } = await import('../src/services/auth.js');
const { googleConfig, GOOGLE_CALLBACK_PATH } = await import('../src/services/google-auth.js');
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'fixture-key' };

const db = getDb();
const local = db.prepare('SELECT password_hash FROM users WHERE id = 1').get();
const addUser = db.prepare('INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)');
const gmailStaff = addUser.run('CaseStaff@GMAIL.COM', local.password_hash, 'staff').lastInsertRowid;
const workspaceUser = addUser.run('faculty@university.example', local.password_hash, 'student').lastInsertRowid;

const server = app.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const url = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

const users = () => db.prepare('SELECT id, email, role, google_subject FROM users ORDER BY id').all();
const readCookie = (response, name) => response.headers.getSetCookie().find(value => value.startsWith(`${name}=`));
const cookieValue = (cookie, name) => cookie.split(';')[0].slice(name.length + 1);

async function start(session = '', headers = {}) {
  const res = await localFetch(url + '/api/auth/google', { method: 'POST', redirect: 'manual',
    headers: { Cookie: session, ...headers },
  });
  assert.equal(res.status, 303);
  const authorization = new URL(res.headers.get('location'));
  const cookie = readCookie(res, 'googleVerifier');
  return {
    authorization,
    verifier: cookieValue(cookie, 'googleVerifier'),
    cookie: cookie.split(';')[0],
  };
}

function finish(attempt, { code = 'fixture-code', state = attempt.authorization.searchParams.get('state'),
  cookie = attempt.cookie, session = '', error } = {}) {
  const query = new URLSearchParams({ code, state });
  if (error) query.set('error', error);
  return localFetch(`${url}${GOOGLE_CALLBACK_PATH}?${query}`, {
    redirect: 'manual', headers: { Cookie: [cookie, session].filter(Boolean).join('; ') },
  });
}

function googleFixture(attempt, profile = {}, options = {}) {
  const calls = [];
  const claims = {
    iss: 'https://accounts.google.com', aud: process.env.GOOGLE_CLIENT_ID,
    exp: Date.now() / 1000 + 300, nonce: attempt.authorization.searchParams.get('nonce'),
    sub: 'google-default-subject', email: 'google-student@gmail.com', email_verified: true, ...profile,
  };
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: jwk.kid, ...options.header })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const body = `${header}.${payload}`;
  const signature = options.signature || sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url');

  const client = async (endpoint, request) => {
    calls.push(endpoint);
    assert(request.signal instanceof AbortSignal);
    assert.equal(request.redirect, 'error');
    if (endpoint === 'https://oauth2.googleapis.com/token') {
      assert.equal(request.method, 'POST');
      assert.equal(request.body.get('code_verifier'), attempt.verifier);
      assert.equal(request.body.get('client_id'), process.env.GOOGLE_CLIENT_ID);
      assert.equal(request.body.get('redirect_uri'), process.env.PUBLIC_BASE_URL + GOOGLE_CALLBACK_PATH);
      if (options.tokenError === 'network') throw new Error('Fake network failure');
      if (options.tokenError === 'response') return new Response(null, { status: 503 });
      return Response.json({ id_token: options.token || `${body}.${signature}` });
    }
    assert.equal(endpoint, 'https://www.googleapis.com/oauth2/v3/certs');
    if (options.keyError) return new Response(null, { status: 503 });
    if (options.releaseTogether) await options.releaseTogether();
    return Response.json({ keys: options.keys || [jwk] });
  };
  return { calls, client };
}

function fakeGoogle(t, attempt, profile, options) {
  const { calls, client } = googleFixture(attempt, profile, options);
  t.mock.method(globalThis, 'fetch', client);
  return calls;
}

async function signIn(email) {
  const res = await localFetch(url + '/login', {
    method: 'POST', redirect: 'manual', body: new URLSearchParams({ email, password: 'password123' }),
  });
  assert.equal(res.status, 302);
  return readCookie(res, 'sessionId').split(';')[0];
}

test('Google settings require complete credentials and a canonical origin', () => {
  const configured = { GOOGLE_CLIENT_ID: 'fixture-client', GOOGLE_CLIENT_SECRET: 'fixture-secret' };
  assert.equal(googleConfig({}), null);
  for (const options of [
    { GOOGLE_CLIENT_ID: 'id' },
    { GOOGLE_CLIENT_SECRET: 'secret' },
    configured,
  ]) assert.throws(() => googleConfig(options), /requires/);
  assert.throws(() => googleConfig({ ...configured, PUBLIC_BASE_URL: 'invalid' }), /must be an origin/);
  for (const invalid of ['http://example.invalid', 'https://example.invalid/path', 'https://example.invalid/?x=1',
    'https://example.invalid/#hash', 'https://user@example.invalid', 'https://user:pass@example.invalid']) {
    assert.throws(() => googleConfig({ ...configured, PUBLIC_BASE_URL: invalid }), /HTTPS origin/);
  }
  assert.throws(() => googleConfig({ ...configured, PUBLIC_BASE_URL: 'http://localhost:3000', NODE_ENV: 'production' }), /HTTPS origin/);
  assert.equal(googleConfig({ ...configured, PUBLIC_BASE_URL: 'http://localhost:3000' }).secure, false);
  assert.equal(googleConfig({ ...configured, PUBLIC_BASE_URL: 'http://127.0.0.1:3000' }).secure, false);
  assert.equal(googleConfig({ ...configured, PUBLIC_BASE_URL: 'http://[::1]:3000' }).secure, false);
  assert.equal(googleConfig({ ...configured, PUBLIC_BASE_URL: 'https://example.invalid/' }).secure, true);
});

test('AC-19: Google callback validates browser binding, expiry, cancellation and one-time state', async t => {
  const unexpected = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected provider request'));
  const attempt = await start();
  assert.equal(attempt.authorization.origin, 'https://accounts.google.com');
  assert.equal(attempt.authorization.searchParams.get('scope'), 'openid email');
  assert.equal(attempt.authorization.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(attempt.authorization.searchParams.get('code_challenge'),
    createHash('sha256').update(attempt.verifier).digest('base64url'));
  for (const options of [{ state: 'wrong' }, { state: 'X'.repeat(43) }, { cookie: '' },
    { cookie: 'googleVerifier=' + 'X'.repeat(43) }]) {
    const rejected = await finish(attempt, options);
    assert.equal(rejected.status, 400);
    assert.match(await rejected.text(), /expired or is invalid/);
  }
  const canceled = await finish(attempt, { error: 'access_denied' });
  assert.match(await canceled.text(), /was canceled/);
  assert.match(await (await finish(attempt)).text(), /expired or is invalid/);
  const stale = await start();
  db.prepare('UPDATE google_sign_in_attempts SET expires_at = 0 WHERE state = ?')
    .run(stale.authorization.searchParams.get('state'));
  assert.match(await (await finish(stale)).text(), /expired or is invalid/);
  const loggedIn = await signIn('student@university.edu');
  const linking = await start(loggedIn);
  assert.match(await (await finish(linking)).text(), /expired or is invalid/);
  assert.equal(unexpected.mock.callCount(), 0);
});

test('AC-20: verified Google email links existing accounts and preserves roles and passwords', async t => {
  let attempt = await start();
  let calls = fakeGoogle(t, attempt, { sub: 'staff-subject', email: 'casestaff@gmail.com' });
  const first = await finish(attempt);
  assert.equal(first.status, 302);
  assert.equal(calls.length, 2);
  assert.equal((await validateSession(unsignSessionId(cookieValue(readCookie(first, 'sessionId'), 'sessionId')))).id, gmailStaff);
  assert.equal(users().find(user => user.id === gmailStaff).role, 'staff');
  assert.equal((await authenticateUser('CaseStaff@GMAIL.COM', 'password123')).id, gmailStaff);
  assert.equal(users().filter(user => user.email.toLowerCase() === 'casestaff@gmail.com').length, 1);
  assert.match(await (await finish(attempt)).text(), /expired or is invalid/);
  assert.equal(calls.length, 2);

  attempt = await start();
  fakeGoogle(t, attempt, { sub: 'workspace-subject', email: 'faculty@university.example', hd: 'university.example' });
  assert.equal((await finish(attempt)).status, 302);
  assert.equal(users().find(user => user.id === workspaceUser).google_subject, 'workspace-subject');

  attempt = await start();
  fakeGoogle(t, attempt, { sub: 'staff-subject', email: 'changed-address@gmail.com' });
  assert.equal((await finish(attempt)).status, 302);
  assert.equal(users().find(user => user.id === gmailStaff).email, 'CaseStaff@GMAIL.COM');

  attempt = await start();
  fakeGoogle(t, attempt, { sub: 'other-staff-subject', email: 'casestaff@gmail.com' });
  assert.match(await (await finish(attempt)).text(), /already linked to another/);
});

test('AC-20: an externally hosted matching address requires an existing local session', async t => {
  const matched = { sub: 'student-local-subject', email: 'student@university.edu' };
  let attempt = await start();
  fakeGoogle(t, attempt, matched);
  assert.match(await (await finish(attempt)).text(), /Sign in with your password/);
  assert.equal(users().find(user => user.id === 1).google_subject, null);

  const localSession = await signIn('student@university.edu');
  attempt = await start(localSession);
  fakeGoogle(t, attempt, { sub: 'not-my-account', email: 'another@gmail.com' });
  assert.match(await (await finish(attempt, { session: localSession })).text(), /same email/);

  attempt = await start(localSession);
  fakeGoogle(t, attempt, { sub: 'staff-subject', email: 'casestaff@gmail.com' });
  assert.match(await (await finish(attempt, { session: localSession })).text(), /linked to a different account/);

  attempt = await start(localSession);
  fakeGoogle(t, attempt, matched);
  const linked = await finish(attempt, { session: localSession });
  assert.equal(linked.status, 302);
  assert.equal(users().find(user => user.id === 1).google_subject, matched.sub);
  assert.equal(await validateSession(unsignSessionId(cookieValue(localSession, 'sessionId'))), null);
  assert.notEqual(readCookie(linked, 'sessionId').split(';')[0], localSession);
});

test('AC-20: a new Google account is a student and cannot sign in using a password', async t => {
  const attempt = await start();
  fakeGoogle(t, attempt, { role: 'staff' });
  const res = await finish(attempt);
  assert.equal(res.status, 302);
  assert.equal(users().find(user => user.google_subject === 'google-default-subject').role, 'student');
  assert.equal(await authenticateUser('google-student@gmail.com', 'password123'), null);
  assert.match(readCookie(res, 'sessionId'), /HttpOnly; Secure; SameSite=Lax/);
  assert.match(readCookie(res, 'googleVerifier'), /Path=\/api\/auth\/google; Expires=/);
});

test('Google rejects detached claims, unavailable endpoints and unverifiable identities', async t => {
  addUser.run('duplicates@gmail.com', local.password_hash, 'student');
  addUser.run('Duplicates@gmail.com', local.password_hash, 'staff');
  const fixtures = [
    [{ iss: 'https://other.invalid' }, {}],
    [{ aud: 'wrong-client' }, {}],
    [{ azp: 'wrong-client' }, {}],
    [{ azp: process.env.GOOGLE_CLIENT_ID, exp: 'invalid' }, {}],
    [{ exp: 0 }, {}],
    [{ nonce: 'wrong-nonce' }, {}],
    [{}, { token: 'malformed' }],
    [{}, { header: { alg: 'none' } }],
    [{}, { keys: [] }],
    [{}, { signature: 'invalid' }],
    [{}, { tokenError: 'network' }],
    [{}, { tokenError: 'response' }],
    [{}, { keyError: true }],
    [{ email_verified: false }, {}],
    [{ sub: '' }, {}],
    [{ sub: 17 }, {}],
    [{ sub: 'z'.repeat(256) }, {}],
    [{ email: null }, {}],
    [{ email: 'invalid email' }, {}],
    [{ email: 'z'.repeat(256) + '@gmail.com' }, {}],
    [{ sub: 'duplicate-subject', email: 'duplicates@gmail.com' }, {}],
  ];
  for (const [claims, options] of fixtures) {
    const attempt = await start();
    fakeGoogle(t, attempt, claims, options);
    const rejected = await finish(attempt);
    assert.equal(rejected.status, 400);
    assert.equal(readCookie(rejected, 'sessionId'), undefined);
    t.mock.restoreAll();
  }
  assert.equal(users().some(user => user.google_subject === 'duplicate-subject'), false);
});

test('AC-21: logout is a same-site protected POST that clears and revokes the browser session', async () => {
  const session = await signIn('student@university.edu');
  const denied = await localFetch(url + '/logout', {
    method: 'POST', redirect: 'manual', headers: { Cookie: session, 'Sec-Fetch-Site': 'cross-site' },
  });
  assert.equal(denied.status, 403);
  const response = await localFetch(url + '/logout', {
    method: 'POST', redirect: 'manual', headers: { Cookie: session },
  });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/login');
  assert.match(readCookie(response, 'sessionId'), /^sessionId=; Path=\/; Expires=.*; HttpOnly; Secure; SameSite=Lax/);
  assert.equal(await validateSession(unsignSessionId(cookieValue(session, 'sessionId'))), null);
  const former = await localFetch(url + '/workstations', { redirect: 'manual', headers: { Cookie: session } });
  assert.equal(former.headers.get('location'), '/login');
  assert.equal(unsignSessionId(signSessionId('fixture-session-id') + 'zz'), null);
});

test('concurrent Google registrations keep one account and reject a conflicting subject', async () => {
  const { finishGoogleSignIn, startGoogleSignIn } = await import('../src/services/google-auth.js');
  const config = googleConfig(process.env);

  async function race(email, subjects) {
    let arrived = 0;
    let release;
    const ready = new Promise(resolve => { release = resolve; });
    const releaseTogether = async () => {
      arrived++;
      if (arrived === 2) release();
      await ready;
    };
    const attempts = await Promise.all(subjects.map(() => startGoogleSignIn(config)));
    return Promise.allSettled(attempts.map(({ authorizationUrl, verifier }, index) => {
      const authorization = new URL(authorizationUrl);
      const { client } = googleFixture({ authorization, verifier }, { sub: subjects[index], email }, { releaseTogether });
      return finishGoogleSignIn({ state: authorization.searchParams.get('state'), code: 'fixture-code', verifier, config }, client);
    }));
  }

  const identical = await race('same-registration@gmail.com', ['same-subject', 'same-subject']);
  assert(identical.every(result => result.status === 'fulfilled'));
  assert.equal(identical[0].value.id, identical[1].value.id);
  assert.equal(users().filter(user => user.email === 'same-registration@gmail.com').length, 1);

  const conflict = await race('conflicting-registration@gmail.com', ['subject-a', 'subject-b']);
  assert.equal(conflict.filter(result => result.status === 'fulfilled').length, 1);
  const rejected = conflict.find(result => result.status === 'rejected');
  assert.match(rejected.reason.message, /account changed during sign-in/);
  assert.equal(users().filter(user => user.email === 'conflicting-registration@gmail.com').length, 1);
});
