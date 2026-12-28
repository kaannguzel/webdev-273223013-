import test, { describe, it, after } from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';

const runPgTests = process.env.RUN_PG_TESTS === 'true';
const testDbUrl = process.env.TEST_DATABASE_URL;
const prodDbUrl = process.env.DATABASE_URL;

function normalizeDbUrl(urlStr) {
  if (!urlStr) return null;
  try {
    const u = new URL(urlStr);
    let hostname = u.hostname.replace(/-pooler\./, '.');
    return {
      host: hostname,
      port: u.port || '5432',
      pathname: u.pathname,
      username: u.username
    };
  } catch {
    return null;
  }
}

if (runPgTests && prodDbUrl) {
  const testNorm = normalizeDbUrl(testDbUrl);
  const prodNorm = normalizeDbUrl(prodDbUrl);
  if (testNorm && prodNorm && testNorm.host === prodNorm.host && testNorm.port === prodNorm.port && testNorm.pathname === prodNorm.pathname) {
    console.error('FATAL: TEST_DATABASE_URL targets the same database instance as production DATABASE_URL.');
    process.exit(1);
  }
}

after(async () => {
  try {
    const { getDb, isPostgres } = await import('../src/db.js');
    if (isPostgres()) {
      const pool = getDb();
      if (pool && typeof pool.end === 'function') {
        await pool.end();
      }
    }
  } catch {
    // Ignore cleanup errors
  }
});

describe('PostgreSQL Integration Tests', { skip: !runPgTests || !testDbUrl }, () => {
  it('1. Repeatable migrations, database initialization, and btree_gist extension', async () => {
    const { initDb, getDb, isPostgres } = await import('../src/db.js');
    assert.strictEqual(isPostgres(), true);

    await initDb();
    await initDb(); // Repeatable migration test

    const pool = getDb();
    const extRes = await pool.query('SELECT extname FROM pg_extension WHERE extname = \'btree_gist\'');
    assert.strictEqual(extRes.rows.length, 1);

    const res = await pool.query('SELECT tablename FROM pg_tables WHERE schemaname = \'public\'');
    const tables = res.rows.map((r) => r.tablename);
    assert.ok(tables.includes('users'));
    assert.ok(tables.includes('labs'));
    assert.ok(tables.includes('workstations'));
    assert.ok(tables.includes('bookings'));
    assert.ok(tables.includes('sessions'));
  });

  it('2. User authentication, session expiration, and service signatures', async () => {
    const { initDb, getDb } = await import('../src/db.js');
    await initDb();
    const pool = getDb();

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync('password123', salt, 64).toString('hex');
    const password_hash = `${salt}:${hash}`;

    const email = `testuser_${Date.now()}@university.edu`;
    const userIns = await pool.query(
      'INSERT INTO users (email, password_hash, role) VALUES ($1, $2, $3) RETURNING id',
      [email, password_hash, 'student']
    );
    const userId = userIns.rows[0].id;

    // Verify service function signatures
    const { authenticateUser, getUserById, createSessionForUser, validateSession, destroySession } = await import('../src/services/auth.js');
    assert.strictEqual(typeof authenticateUser, 'function');
    assert.strictEqual(typeof getUserById, 'function');
    assert.strictEqual(typeof createSessionForUser, 'function');
    assert.strictEqual(typeof validateSession, 'function');
    assert.strictEqual(typeof destroySession, 'function');

    const authUser = await authenticateUser(email, 'password123');
    assert.ok(authUser);
    assert.strictEqual(authUser.id, userId);

    const fetchedUser = await getUserById(userId);
    assert.ok(fetchedUser);
    assert.strictEqual(fetchedUser.email, email);

    const sessionId = await createSessionForUser(authUser);
    assert.ok(sessionId);

    const sessionUser = await validateSession(sessionId);
    assert.ok(sessionUser);
    assert.strictEqual(sessionUser.id, userId);

    const expiredSid = `expired_${Date.now()}`;
    const expiredAt = new Date(Date.now() - 3600000).toISOString();
    await pool.query('INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, $3)', [expiredSid, userId, expiredAt]);
    assert.strictEqual(await validateSession(expiredSid), null);

    await destroySession(sessionId);
    assert.strictEqual(await validateSession(sessionId), null);
  });

  it('3. Booking creation, cancellation, timestamp verification, and student authorization rejection', async () => {
    const { initDb, getDb } = await import('../src/db.js');
    await initDb();
    const pool = getDb();

    const labRes = await pool.query('INSERT INTO labs (name) VALUES ($1) RETURNING id', [`Lab PG ${Date.now()}`]);
    const labId = labRes.rows[0].id;

    const wsRes = await pool.query('INSERT INTO workstations (lab_id, name) VALUES ($1, $2) RETURNING id', [labId, 'PG WS 1']);
    const workstationId = wsRes.rows[0].id;

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync('password123', salt, 64).toString('hex');
    const password_hash = `${salt}:${hash}`;
    const userRes = await pool.query(
      'INSERT INTO users (email, password_hash, role) VALUES ($1, $2, $3) RETURNING id, email, role',
      [`student_${Date.now()}@university.edu`, password_hash, 'student']
    );
    const studentUser = userRes.rows[0];

    // Explicit student authorization rejection tests for staff-only service functions
    const { createLab, createWorkstation, getAvailableWorkstations } = await import('../src/services/labs.js');
    const { createBooking, cancelBooking, getUserBookings, getBookings } = await import('../src/services/bookings.js');

    assert.strictEqual(typeof createLab, 'function');
    assert.strictEqual(typeof createWorkstation, 'function');
    assert.strictEqual(typeof getAvailableWorkstations, 'function');
    assert.strictEqual(typeof createBooking, 'function');
    assert.strictEqual(typeof cancelBooking, 'function');
    assert.strictEqual(typeof getUserBookings, 'function');
    assert.strictEqual(typeof getBookings, 'function');

    await assert.rejects(async () => {
      await createLab('Unauthorized Lab', studentUser);
    }, (err) => err.status === 403);

    await assert.rejects(async () => {
      await createWorkstation({ lab_id: labId, name: 'Unauthorized WS' }, studentUser);
    }, (err) => err.status === 403);

    const start = new Date(Date.now() + 86400000).toISOString();
    const end = new Date(Date.now() + 90000000).toISOString();

    const booking = await createBooking({
      workstation_id: workstationId,
      user_id: studentUser.id,
      start_time: start,
      end_time: end,
    });
    assert.ok(booking);
    assert.strictEqual(booking.workstation_id, workstationId);

    // Verify actual timestamp values against expected values
    const bookingRowRes = await pool.query('SELECT start_time, end_time FROM bookings WHERE id = $1', [booking.id]);
    const dbBooking = bookingRowRes.rows[0];
    assert.strictEqual(new Date(dbBooking.start_time).toISOString(), new Date(start).toISOString());
    assert.strictEqual(new Date(dbBooking.end_time).toISOString(), new Date(end).toISOString());

    // Cancel booking
    const success = await cancelBooking(booking.id, studentUser);
    assert.strictEqual(success, true);
  });

  it('4. R4: concurrent overlaps return a booking conflict and PostgreSQL enforces SQLSTATE 23P01', async () => {
    const { initDb, getDb } = await import('../src/db.js');
    await initDb();
    const pool = getDb();

    const labRes = await pool.query('INSERT INTO labs (name) VALUES ($1) RETURNING id', [`Lab Concurrency ${Date.now()}`]);
    const labId = labRes.rows[0].id;

    const wsRes = await pool.query('INSERT INTO workstations (lab_id, name) VALUES ($1, $2) RETURNING id', [labId, 'Fresh WS']);
    const workstationId = wsRes.rows[0].id;

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync('password123', salt, 64).toString('hex');
    const password_hash = `${salt}:${hash}`;
    const userRes1 = await pool.query('INSERT INTO users (email, password_hash, role) VALUES ($1, $2, $3) RETURNING id', [`u1_${Date.now()}@university.edu`, password_hash, 'student']);
    const userRes2 = await pool.query('INSERT INTO users (email, password_hash, role) VALUES ($1, $2, $3) RETURNING id', [`u2_${Date.now()}@university.edu`, password_hash, 'student']);
    const u1Id = userRes1.rows[0].id;
    const u2Id = userRes2.rows[0].id;

    const { createBooking } = await import('../src/services/bookings.js');
    const { createBooking: insertBooking } = await import('../src/data/bookings.js');

    function bookingConflict(error) {
      assert.strictEqual(error.code, 'BOOKING_CONFLICT');
      assert.strictEqual(error.message, 'Booking overlaps with an existing booking');
      assert.ok(!('status' in error));
      assert.ok(!('statusCode' in error));
      return true;
    }

    const start = new Date(Date.now() + 100000000).toISOString();
    const end = new Date(Date.now() + 104000000).toISOString();

    // 4a. Real concurrent booking test using Promise.allSettled with two simultaneous overlapping requests
    const results = await Promise.allSettled([
      createBooking({ workstation_id: workstationId, user_id: u1Id, start_time: start, end_time: end }),
      createBooking({ workstation_id: workstationId, user_id: u2Id, start_time: start, end_time: end })
    ]);

    const fulfilled = results.filter(r => r.status === 'fulfilled');
    const rejected = results.filter(r => r.status === 'rejected');

    assert.strictEqual(fulfilled.length, 1);
    assert.strictEqual(rejected.length, 1);
    bookingConflict(rejected[0].reason);

    const countRes = await pool.query('SELECT COUNT(*) as count FROM bookings WHERE workstation_id = $1', [workstationId]);
    assert.strictEqual(parseInt(countRes.rows[0].count, 10), 1);

    // 4b. Direct PostgreSQL constraint test verifying SQLSTATE 23P01 for overlapping inserts
    const start2 = new Date(Date.now() + 101000000).toISOString();
    const end2 = new Date(Date.now() + 103000000).toISOString();
    await assert.rejects(() => insertBooking({
      workstation_id: workstationId, user_id: u1Id, start_time: start2, end_time: end2,
    }), bookingConflict);

    let sqlState23P01Triggered = false;
    try {
      await pool.query(
        'INSERT INTO bookings (workstation_id, user_id, start_time, end_time) VALUES ($1, $2, $3::timestamptz, $4::timestamptz)',
        [workstationId, u1Id, start2, end2]
      );
    } catch (err) {
      if (err.code === '23P01') {
        sqlState23P01Triggered = true;
      }
    }
    assert.strictEqual(sqlState23P01Triggered, true);
  });

  it('5. Adjacent bookings are allowed', async () => {
    const { initDb, getDb } = await import('../src/db.js');
    await initDb();
    const pool = getDb();

    const labRes = await pool.query('INSERT INTO labs (name) VALUES ($1) RETURNING id', [`Lab Adj ${Date.now()}`]);
    const labId = labRes.rows[0].id;

    const wsRes = await pool.query('INSERT INTO workstations (lab_id, name) VALUES ($1, $2) RETURNING id', [labId, 'Adj WS']);
    const workstationId = wsRes.rows[0].id;

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync('password123', salt, 64).toString('hex');
    const password_hash = `${salt}:${hash}`;
    const userRes = await pool.query('INSERT INTO users (email, password_hash, role) VALUES ($1, $2, $3) RETURNING id', [`adj_${Date.now()}@university.edu`, password_hash, 'student']);
    const userId = userRes.rows[0].id;

    const { createBooking } = await import('../src/services/bookings.js');

    const start1 = new Date(Date.now() + 200000000).toISOString();
    const end1 = new Date(Date.now() + 204000000).toISOString();
    const start2 = end1; // Adjacent
    const end2 = new Date(Date.now() + 208000000).toISOString();

    const b1 = await createBooking({ workstation_id: workstationId, user_id: userId, start_time: start1, end_time: end1 });
    assert.ok(b1);

    const b2 = await createBooking({ workstation_id: workstationId, user_id: userId, start_time: start2, end_time: end2 });
    assert.ok(b2);
  });

  it('6. TLS stays active and Google sign-in state is consumed once across PostgreSQL connections', async () => {
    const { getDb, initDb } = await import('../src/db.js');
    const { consumeGoogleAttempt, saveGoogleAttempt } = await import('../src/data/google-auth.js');
    const { createGoogleUser, findUserByGoogleSubject } = await import('../src/data/users.js');
    await initDb();
    const pool = getDb();
    // Neon terminates TLS at its proxy. Inspect the driver's socket to the proxy.
    const client = await pool.connect();
    try {
      assert.strictEqual(client.connection.stream.encrypted, true);
      assert.strictEqual(client.connection.stream.authorized, true);
    } finally {
      client.release();
    }

    const fixture = crypto.randomUUID();
    const now = Date.now();
    await saveGoogleAttempt(fixture, 'fixture-browser-binding', now, now + 60_000);
    try {
      const attempts = await Promise.all([
        consumeGoogleAttempt(fixture, 'fixture-browser-binding', now),
        consumeGoogleAttempt(fixture, 'fixture-browser-binding', now),
      ]);
      assert.strictEqual(attempts.filter(Boolean).length, 1);
      const email = `oauth-${fixture}@example.invalid`;
      const created = await createGoogleUser(email, fixture);
      assert.deepStrictEqual(await findUserByGoogleSubject(fixture), created);
      assert.strictEqual(created.role, 'student');
      assert.strictEqual(await createGoogleUser(email, fixture), null);
    } finally {
      await pool.query('DELETE FROM users WHERE google_subject = $1', [fixture]);
      await pool.query('DELETE FROM google_sign_in_attempts WHERE state = $1', [fixture]);
    }
  });

  it('7. The optional demo seed fills missing inventory, preserves rows and is safe to rerun', async () => {
    const { getDb } = await import('../src/db.js');
    const sql = await readFile(new URL('../seeds/production-demo.sql', import.meta.url), 'utf8');
    const client = await getDb().connect();
    try {
      // Session-local tables isolate this fixture even from other PostgreSQL tests.
      await client.query(`
        CREATE TEMP TABLE labs (id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text UNIQUE NOT NULL);
        CREATE TEMP TABLE workstations (
          id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          lab_id integer NOT NULL REFERENCES labs(id), name text NOT NULL
        );
        INSERT INTO labs (name) VALUES ('Exercise 4 Demo Lab'), ('Existing lab');
        INSERT INTO workstations (lab_id, name) VALUES (1, 'Demo Workstation 1'), (2, 'Existing workstation');
      `);
      const readInventory = () => client.query(`
        SELECT workstations.id, labs.name AS lab, workstations.name
        FROM workstations JOIN labs ON labs.id = workstations.lab_id
        ORDER BY workstations.id
      `);
      const before = (await readInventory()).rows;
      await client.query(sql);
      const first = (await readInventory()).rows;
      assert.deepStrictEqual(first.slice(0, 2), before);
      assert.deepStrictEqual(first.slice(2), [
        { id: 3, lab: 'Exercise 4 Demo Lab', name: 'Demo Workstation 2' },
      ]);
      await client.query(sql);
      assert.deepStrictEqual((await readInventory()).rows, first);
      assert.deepStrictEqual((await client.query('SELECT id, name FROM labs ORDER BY id')).rows, [
        { id: 1, name: 'Exercise 4 Demo Lab' },
        { id: 2, name: 'Existing lab' },
      ]);
    } finally {
      client.release(true);
    }
  });
});
