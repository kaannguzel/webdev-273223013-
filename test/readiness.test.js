import { after, test } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
process.env.SESSION_SECRET = 'fixture-session-value';

const { app, signSessionId } = await import('../src/server.js');
const { getDb } = await import('../src/db.js');
const { createSessionForUser } = await import('../src/services/auth.js');
const { suggestAvailableBooking, suggestBooking } = await import('../src/services/model.js');

const server = app.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const url = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

const user = { id: 1, role: 'student', email: 'fixture@example.invalid' };
const start = new Date(Date.now() + 86400000);
const end = new Date(start.getTime() + 3600000);
const range = { start_time: start.toISOString(), end_time: end.toISOString() };
const providerResponse = ({ workstation_id = 1, ...overrides } = {}) => ({
  ok: true,
  json: async () => ({ candidates: [{ content: { parts: [{
    text: JSON.stringify({ workstation_id, ...range, ...overrides }),
  }] } }] }),
});

test('unknown paths, malformed JSON and form sign-in errors have readable responses', async () => {
  const unknown = await fetch(url + '/missing');
  assert.equal(unknown.status, 404);
  assert.match(await unknown.text(), /Page not found/);
  const malformed = await fetch(url + '/bookings', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: '{"private_fixture":',
  });
  assert.equal(malformed.status, 400);
  assert.deepEqual(await malformed.json(), { error: 'The request contains invalid JSON.' });
  const invalid = await fetch(url + '/login', {
    method: 'POST', body: new URLSearchParams({ email: user.email, password: 'bad-password' }),
  });
  assert.equal(invalid.status, 401);
  assert.match(await invalid.text(), /Invalid email or password/);
});

test('staff form submission redirects and stored markup is rendered as text', async () => {
  getDb().prepare('INSERT INTO users (id, email, password_hash, role) VALUES (?, ?, ?, ?)')
    .run(2, 'staff-fixture@example.invalid', 'unused-test-hash', 'staff');
  const sessionId = await createSessionForUser({ id: 2 });
  const headers = { Cookie: 'sessionId=' + signSessionId(sessionId) };
  const labName = '<strong>fixture lab</strong>';
  const created = await fetch(url + '/labs', {
    method: 'POST', headers, redirect: 'manual', body: new URLSearchParams({ name: labName }),
  });
  assert.equal(created.status, 302);
  const page = await fetch(url + '/workstations', { headers });
  const html = await page.text();
  assert.match(html, /&lt;strong&gt;fixture lab&lt;\/strong&gt;/);
  assert.equal(html.includes(labName), false);
});

test('suggestion rejects unauthenticated, staff and invalid requests before contacting a provider', async () => {
  const client = () => assert.fail('Unexpected provider request');
  await assert.rejects(suggestAvailableBooking(range, null, client), { status: 401 });
  await assert.rejects(suggestAvailableBooking(range, { role: 'staff' }, client), { status: 403 });
  await assert.rejects(suggestAvailableBooking({ ...range, end_time: range.start_time }, user, client), { status: 422 });
  assert.deepEqual(await suggestAvailableBooking({ ...range, workstation_id: 9999 }, user, client),
    { workstation: null, source: 'fallback' });
});

test('AC-18: suggestion sends only booking dates and candidate IDs and rechecks provider output', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected real network call'));
  process.env.GEMINI_API_KEY = 'fake-model-fixture';
  try {
    let calls = 0;
    const valid = await suggestAvailableBooking({ ...range, workstation_id: 1, email: user.email }, user,
      async (endpoint, options) => {
        calls++;
        const prompt = JSON.parse(options.body).contents[0].parts[0].text;
        assert.match(prompt, /"workstation_ids":\[1\]/);
        assert.equal(prompt.includes(user.email), false);
        assert.equal(new URL(endpoint).search, '');
        return providerResponse();
      });
    assert.equal(calls, 1);
    assert.equal(valid.source, 'model');
    assert.equal(valid.workstation.id, 1);

    for (const candidate of [
      { workstation_id: 2 },
      { start_time: new Date(start.getTime() - 60000).toISOString() },
      { end_time: range.start_time },
      { end_time: new Date(end.getTime() + 60000).toISOString() },
    ]) {
      const result = await suggestAvailableBooking({ ...range, workstation_id: 1 }, user,
        async () => providerResponse(candidate));
      assert.equal(result.source, 'fallback');
      assert.equal(result.workstation.id, 1);
    }

    const becameBusy = await suggestAvailableBooking({ ...range, workstation_id: 1 }, user, async () => {
      getDb().prepare('INSERT INTO bookings (workstation_id, user_id, start_time, end_time) VALUES (?, ?, ?, ?)')
        .run(1, user.id, range.start_time, range.end_time);
      return providerResponse();
    });
    assert.equal(becameBusy.workstation, null);
  } finally {
    delete process.env.GEMINI_API_KEY;
  }
});

test('AC-18: suggestion endpoint returns a checked local option when the key is absent', async () => {
  const sessionId = await createSessionForUser(user);
  const res = await fetch(url + '/suggestions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: 'sessionId=' + signSessionId(sessionId) },
    body: JSON.stringify({ ...range, workstation_id: 2 }),
  });
  assert.equal(res.status, 200);
  const suggestion = await res.json();
  assert.equal(suggestion.source, 'fallback');
  assert.equal(suggestion.workstation.id, 2);
});

test('incomplete provider times use default times and a stalled response body is bounded', async () => {
  process.env.GEMINI_API_KEY = 'fake-model-fixture';
  try {
    const defaultTimes = await suggestBooking({ day: '2099-01-01' }, async () => ({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: '{"workstation_id":1}' }] } }] }),
    }));
    assert.equal(defaultTimes.start_time, '2099-01-01T09:00:00Z');
    assert.equal(defaultTimes.end_time, '2099-01-01T11:00:00Z');
    const unspecifiedDay = await suggestBooking(undefined, async () => ({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: '{"workstation_id":1}' }] } }] }),
    }));
    assert.equal(unspecifiedDay.source, 'model');
    assert.match(unspecifiedDay.start_time, /T09:00:00Z$/);
    const stalled = await suggestBooking({}, async () => ({ ok: true, json: () => new Promise(() => {}) }), 15);
    assert.equal(stalled.source, 'fallback');
  } finally {
    delete process.env.GEMINI_API_KEY;
  }
});

test('model fallback selects an available workstation without inventing fixtures', async () => {
  const later = await suggestAvailableBooking({
    start_time: new Date(end.getTime() + 3600000).toISOString(),
    end_time: new Date(end.getTime() + 7200000).toISOString(),
  }, user);
  assert.equal(later.workstation.id, 1);
  const result = await suggestAvailableBooking(range, user);
  assert.equal(result.workstation.id, 2);
  const db = getDb();
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM bookings; DELETE FROM workstations');
    const empty = await suggestBooking({ day: '2099-01-01' });
    assert.equal(empty.workstation, null);
  } finally {
    db.exec('ROLLBACK');
  }
});

test('health service recovers after a synchronous probe failure', async () => {
  const { checkDatabaseHealth } = await import('../src/services/health.js');
  const failed = await checkDatabaseHealth({ ping() { throw new Error('fixture failure'); } });
  assert.equal(failed.ok, false);
  const healthy = await checkDatabaseHealth();
  assert.equal(healthy.ok, true);
});
