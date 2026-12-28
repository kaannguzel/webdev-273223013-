import test, { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Use a separate test database
const testDbPath = path.join(process.cwd(), 'test-database-slice2.sqlite');
if (fs.existsSync(testDbPath)) {
  fs.unlinkSync(testDbPath);
}
process.env.DB_PATH = testDbPath;
process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-session-secret';

const { initDb, getDb } = await import('../src/db.js');
initDb();

const bookingsMigrationPath = path.join(process.cwd(), 'migrations', '002_bookings.sql');
if (fs.existsSync(bookingsMigrationPath)) {
  getDb().exec(fs.readFileSync(bookingsMigrationPath, 'utf8'));
}

const sessionsMigrationPath = path.join(process.cwd(), 'migrations', '003_sessions.sql');
if (fs.existsSync(sessionsMigrationPath)) {
  getDb().exec(fs.readFileSync(sessionsMigrationPath, 'utf8'));
}

const { createBooking, cancelBooking, getBookings } = await import('../src/services/bookings.js');
const { app } = await import('../src/server.js');

let server;
let baseUrl;

before(async () => {
  const db = getDb();
  // Seed user 2 for testing
  db.prepare('INSERT INTO users (id, email, password_hash, role) VALUES (?, ?, ?, ?)').run(
    2,
    'other@university.edu',
    'hash',
    'student'
  );

  await new Promise((resolve) => {
    server = app.listen(0, () => {
      const port = server.address().port;
      baseUrl = `http://localhost:${port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise((resolve) => {
    server.close(() => {
      if (fs.existsSync(testDbPath)) {
        fs.unlinkSync(testDbPath);
      }
      resolve();
    });
  });
});

function bookingError(code, message) {
  return (error) => {
    assert.strictEqual(error.code, code);
    assert.strictEqual(error.message, message);
    assert.ok(!('status' in error));
    assert.ok(!('statusCode' in error));
    return true;
  };
}

function bookingCount() {
  return getDb().prepare('SELECT COUNT(*) AS count FROM bookings').get().count;
}

describe('Slice 2: Booking Service Rules (Direct Service Tests)', () => {
  const workstationId = 1;
  const userId1 = 1;
  const userId2 = 2;

  it('AC-12 & R4: start time in the past throws a booking error', async () => {
    const pastStart = new Date(Date.now() - 3600000).toISOString();
    const futureEnd = new Date(Date.now() + 3600000).toISOString();

    await assert.rejects(
      async () => {
        await createBooking({
          workstation_id: workstationId,
          user_id: userId1,
          start_time: pastStart,
          end_time: futureEnd,
        });
      },
      bookingError('BOOKING_INVALID_START', 'Start time must be in the future')
    );
  });

  it('AC-14 & R4: end time not after start time throws a booking error', async () => {
    const futureStart = new Date(Date.now() + 3600000).toISOString();
    const futureEndBeforeStart = new Date(Date.now() + 1800000).toISOString();

    await assert.rejects(
      async () => {
        await createBooking({
          workstation_id: workstationId,
          user_id: userId1,
          start_time: futureStart,
          end_time: futureEndBeforeStart,
        });
      },
      bookingError('BOOKING_INVALID_END', 'End time must be after start time')
    );
  });

  it('AC-12: valid future booking is created successfully via service', async () => {
    const start = new Date(Date.now() + 86400000).toISOString();
    const end = new Date(Date.now() + 90000000).toISOString();

    const booking = await createBooking({
      workstation_id: workstationId,
      user_id: userId1,
      start_time: start,
      end_time: end,
    });

    assert.ok(booking.id);
    assert.strictEqual(booking.user_id, userId1);
  });

  it('AC-13 & R4: overlapping booking throws a booking conflict', async () => {
    const start = new Date(Date.now() + 172800000).toISOString();
    const end = new Date(Date.now() + 176400000).toISOString();

    await createBooking({
      workstation_id: workstationId,
      user_id: userId1,
      start_time: start,
      end_time: end,
    });

    const overlapStart = new Date(new Date(start).getTime() + 1800000).toISOString();
    const overlapEnd = new Date(new Date(end).getTime() + 1800000).toISOString();

    await assert.rejects(
      async () => {
        await createBooking({
          workstation_id: workstationId,
          user_id: userId2,
          start_time: overlapStart,
          end_time: overlapEnd,
        });
      },
      bookingError('BOOKING_CONFLICT', 'Booking overlaps with an existing booking')
    );
  });

  it('AC-17 & R4: non-owner cancellation throws a forbidden booking error', async () => {
    const start = new Date(Date.now() + 259200000).toISOString();
    const end = new Date(Date.now() + 262800000).toISOString();

    const booking = await createBooking({
      workstation_id: workstationId,
      user_id: userId1,
      start_time: start,
      end_time: end,
    });

    await assert.rejects(
      async () => {
        await cancelBooking(booking.id, { id: userId2, email: 'other@university.edu' });
      },
      bookingError('BOOKING_FORBIDDEN', "Forbidden: cannot cancel another student's booking")
    );

    const success = await cancelBooking(booking.id, { id: userId1, email: 'student@university.edu' });
    assert.strictEqual(success, true);
  });

  it('R4: canceling a nonexistent booking throws a booking not-found error', async () => {
    await assert.rejects(
      async () => {
        await cancelBooking(999999, { id: userId1, email: 'student@university.edu' });
      },
      bookingError('BOOKING_NOT_FOUND', 'Booking not found')
    );
  });

  it('R4: getBookings rejects a missing user with an unauthenticated booking error', async () => {
    await assert.rejects(
      async () => {
        await getBookings(null);
      },
      bookingError('BOOKING_UNAUTHENTICATED', 'Unauthorized')
    );
  });

  it('R4: getBookings rejects an unsupported role with a forbidden booking error', async () => {
    await assert.rejects(
      async () => {
        await getBookings({ id: 1, role: 'unknown' });
      },
      bookingError('BOOKING_FORBIDDEN', 'Forbidden')
    );
  });
});

describe('Slice 2: API Endpoints & Acceptance Criteria', () => {
  async function login(email, password) {
    const res = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email, password }),
      redirect: 'manual',
    });
    return res.headers.get('set-cookie');
  }

  it('AC-15: A signed-out visitor who tries to create a booking receives 401 and no booking is created', async () => {
    const countBefore = bookingCount();
    const start = new Date(Date.now() + 500000000).toISOString();
    const end = new Date(Date.now() + 503600000).toISOString();

    const res = await fetch(`${baseUrl}/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workstation_id: 1, start_time: start, end_time: end }),
    });

    assert.strictEqual(res.status, 401);
    assert.deepStrictEqual(await res.json(), { error: 'Unauthorized' });
    assert.strictEqual(bookingCount(), countBefore);
  });

  it('AC-14: A request with an invalid time range, where the end is not after the start, is refused with 422 and no booking is created', async () => {
    const countBefore = bookingCount();
    const cookie = await login('student@university.edu', 'password123');
    const start = new Date(Date.now() + 500000000).toISOString();
    const endBeforeStart = new Date(Date.now() + 400000000).toISOString();

    const res = await fetch(`${baseUrl}/bookings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
      },
      body: JSON.stringify({ workstation_id: 1, start_time: start, end_time: endBeforeStart }),
    });

    assert.strictEqual(res.status, 422);
    assert.deepStrictEqual(await res.json(), { error: 'End time must be after start time' });
    assert.strictEqual(bookingCount(), countBefore);
  });

  it('R4: POST /bookings preserves the 422 response for a past start time', async () => {
    const countBefore = bookingCount();
    const cookie = await login('student@university.edu', 'password123');
    const res = await fetch(`${baseUrl}/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        workstation_id: 1,
        start_time: new Date(Date.now() - 3600000).toISOString(),
        end_time: new Date(Date.now() + 3600000).toISOString(),
      }),
    });

    assert.strictEqual(res.status, 422);
    assert.deepStrictEqual(await res.json(), { error: 'Start time must be in the future' });
    assert.strictEqual(bookingCount(), countBefore);
  });

  it('AC-3 & AC-12: A signed-in student can create a booking for an existing workstation with a valid future start and end time, and the booking is stored in the database', async () => {
    const cookie = await login('student@university.edu', 'password123');
    const start = new Date(Date.now() + 600000000).toISOString();
    const end = new Date(Date.now() + 603600000).toISOString();

    const res = await fetch(`${baseUrl}/bookings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
      },
      body: JSON.stringify({ workstation_id: 1, start_time: start, end_time: end }),
    });

    assert.strictEqual(res.status, 201);
    const data = await res.json();
    assert.ok(data.id);
    assert.deepStrictEqual(data, {
      id: data.id, workstation_id: 1, user_id: 1, start_time: start, end_time: end,
    });
    assert.deepStrictEqual({ ...getDb().prepare('SELECT * FROM bookings WHERE id = ?').get(data.id) }, data);
  });

  it('AC-4 & AC-13: A booking that overlaps an existing booking for the same workstation is refused with 409, and no second booking row is created', async () => {
    const cookie = await login('student@university.edu', 'password123');
    const start = new Date(Date.now() + 700000000).toISOString();
    const end = new Date(Date.now() + 703600000).toISOString();

    const createRes = await fetch(`${baseUrl}/bookings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
      },
      body: JSON.stringify({ workstation_id: 1, start_time: start, end_time: end }),
    });
    assert.strictEqual(createRes.status, 201);
    const countBeforeOverlap = bookingCount();

    const overlapStart = new Date(new Date(start).getTime() + 1800000).toISOString();
    const overlapEnd = new Date(new Date(end).getTime() + 1800000).toISOString();

    const res = await fetch(`${baseUrl}/bookings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
      },
      body: JSON.stringify({ workstation_id: 1, start_time: overlapStart, end_time: overlapEnd }),
    });

    assert.strictEqual(res.status, 409);
    assert.deepStrictEqual(await res.json(), { error: 'Booking overlaps with an existing booking' });
    assert.strictEqual(bookingCount(), countBeforeOverlap);
  });

  it('AC-5 & AC-16: A student can cancel their own booking and receives 204, and the booking row is removed', async () => {
    const cookie = await login('student@university.edu', 'password123');
    const start = new Date(Date.now() + 800000000).toISOString();
    const end = new Date(Date.now() + 803600000).toISOString();

    const createRes = await fetch(`${baseUrl}/bookings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
      },
      body: JSON.stringify({ workstation_id: 2, start_time: start, end_time: end }),
    });
    const booking = await createRes.json();

    const cancelRes = await fetch(`${baseUrl}/bookings/${booking.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });

    assert.strictEqual(cancelRes.status, 204);
    assert.strictEqual(await cancelRes.text(), '');

    const db = getDb();
    const row = db.prepare('SELECT * FROM bookings WHERE id = ?').get(booking.id);
    assert.strictEqual(row, undefined);
  });

  it('R4: DELETE /bookings preserves the 401 and 404 responses', async () => {
    const url = `${baseUrl}/bookings/999999`;
    const countBefore = bookingCount();
    const signedOut = await fetch(url, { method: 'DELETE' });
    assert.strictEqual(signedOut.status, 401);
    assert.deepStrictEqual(await signedOut.json(), { error: 'Unauthorized' });

    const cookie = await login('student@university.edu', 'password123');
    const missing = await fetch(url, { method: 'DELETE', headers: { Cookie: cookie } });
    assert.strictEqual(missing.status, 404);
    assert.deepStrictEqual(await missing.json(), { error: 'Booking not found' });
    assert.strictEqual(bookingCount(), countBefore);
  });

  it('AC-6 & AC-17: A signed-in student who tries to cancel another student\'s booking receives 403, and the booking remains in the database', async () => {
    const cookie1 = await login('student@university.edu', 'password123');
    const start = new Date(Date.now() + 900000000).toISOString();
    const end = new Date(Date.now() + 903600000).toISOString();

    const createRes = await fetch(`${baseUrl}/bookings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie1,
      },
      body: JSON.stringify({ workstation_id: 2, start_time: start, end_time: end }),
    });
    const booking = await createRes.json();

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync('password123', salt, 64).toString('hex');
    const password_hash = `${salt}:${hash}`;
    getDb().prepare('UPDATE users SET password_hash = ? WHERE email = ?').run(password_hash, 'other@university.edu');

    const cookie2 = await login('other@university.edu', 'password123');

    const cancelRes = await fetch(`${baseUrl}/bookings/${booking.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie2 },
    });

    assert.strictEqual(cancelRes.status, 403);
    assert.deepStrictEqual(await cancelRes.json(), { error: "Forbidden: cannot cancel another student's booking" });

    const db = getDb();
    const row = db.prepare('SELECT * FROM bookings WHERE id = ?').get(booking.id);
    assert.ok(row);
  });
});
