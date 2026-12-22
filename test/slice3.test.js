import test, { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const testDbPath = path.join(process.cwd(), 'test-database-slice3.sqlite');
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

const { app } = await import('../src/server.js');
const { createLab, createWorkstation, getAvailableWorkstations } = await import('../src/services/labs.js');

let server;
let baseUrl;

before(async () => {
  const db = getDb();
  // Seed staff user
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync('password123', salt, 64).toString('hex');
  const password_hash = `${salt}:${hash}`;

  db.prepare('INSERT INTO users (id, email, password_hash, role) VALUES (?, ?, ?, ?)').run(
    10,
    'staff@university.edu',
    password_hash,
    'staff'
  );

  // Seed another student user
  db.prepare('INSERT INTO users (id, email, password_hash, role) VALUES (?, ?, ?, ?)').run(
    20,
    'student2@university.edu',
    password_hash,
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

describe('Slice 3: AC-2, AC-7, AC-8 Tests', () => {
  it('AC-2: Date-based workstation availability filtering and invalid date handling (422)', async () => {
    // 1. Sign in as student
    const loginRes = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: 'student@university.edu', password: 'password123' }),
      redirect: 'manual',
    });
    const cookie = loginRes.headers.get('set-cookie');

    // 2. Open workstations with valid date filter
    const validRes = await fetch(`${baseUrl}/workstations?day=2026-12-01`, {
      headers: { Cookie: cookie },
    });
    assert.strictEqual(validRes.status, 200);

    // 3. Open workstations with invalid date filter (should return 422)
    const invalidRes = await fetch(`${baseUrl}/workstations?day=invalid-date`, {
      headers: { Cookie: cookie },
    });
    assert.strictEqual(invalidRes.status, 422);
  });

  it('AC-7: Authorized lab staff can add a lab and workstation, while unauthenticated or student requests fail (401/403)', async () => {
    // 1. Unauthenticated POST /labs -> 401
    const unauthRes = await fetch(`${baseUrl}/labs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'New Lab' }),
    });
    assert.strictEqual(unauthRes.status, 401);

    // 2. Student sign in & POST /labs -> 403
    const studentLogin = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: 'student@university.edu', password: 'password123' }),
      redirect: 'manual',
    });
    const studentCookie = studentLogin.headers.get('set-cookie');

    const studentLabRes = await fetch(`${baseUrl}/labs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: studentCookie },
      body: JSON.stringify({ name: 'Student Lab' }),
    });
    assert.strictEqual(studentLabRes.status, 403);

    // 3. Staff sign in & POST /labs -> 201
    const staffLogin = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: 'staff@university.edu', password: 'password123' }),
      redirect: 'manual',
    });
    const staffCookie = staffLogin.headers.get('set-cookie');

    const staffLabRes = await fetch(`${baseUrl}/labs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
      body: JSON.stringify({ name: 'Physics Lab' }),
    });
    assert.strictEqual(staffLabRes.status, 201);
    const labData = await staffLabRes.json();
    assert.strictEqual(labData.name, 'Physics Lab');

    // 4. Staff POST /workstations -> 201
    const staffWsRes = await fetch(`${baseUrl}/workstations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
      body: JSON.stringify({ lab_id: labData.id, name: 'Physics WS 1' }),
    });
    assert.strictEqual(staffWsRes.status, 201);
    const wsData = await staffWsRes.json();
    assert.strictEqual(wsData.name, 'Physics WS 1');
  });

  it('AC-8: Staff can view all bookings, while students can only view their own bookings', async () => {
    const db = getDb();
    // Create a booking for student 1 (id 1)
    db.prepare('INSERT INTO bookings (workstation_id, user_id, start_time, end_time) VALUES (?, ?, ?, ?)').run(
      1, 1, '2026-12-10T10:00:00Z', '2026-12-10T12:00:00Z'
    );
    // Create a booking for student 2 (id 20)
    db.prepare('INSERT INTO bookings (workstation_id, user_id, start_time, end_time) VALUES (?, ?, ?, ?)').run(
      2, 20, '2026-12-11T10:00:00Z', '2026-12-11T12:00:00Z'
    );

    // 1. Student 1 views workstations/bookings -> sees only student 1 booking
    const studentLogin = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: 'student@university.edu', password: 'password123' }),
      redirect: 'manual',
    });
    const studentCookie = studentLogin.headers.get('set-cookie');

    const studentViewRes = await fetch(`${baseUrl}/workstations`, {
      headers: { Cookie: studentCookie },
    });
    const studentHtml = await studentViewRes.text();
    assert.ok(studentHtml.includes('Workstation ID: 1') || studentHtml.includes('user_id: 1') || studentHtml.includes('2026-12-10'));
    assert.strictEqual(studentHtml.includes('2026-12-11'), false);

    // 2. Staff views workstations/bookings -> sees all bookings (both student 1 and student 2)
    const staffLogin = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: 'staff@university.edu', password: 'password123' }),
      redirect: 'manual',
    });
    const staffCookie = staffLogin.headers.get('set-cookie');

    const staffViewRes = await fetch(`${baseUrl}/workstations`, {
      headers: { Cookie: staffCookie },
    });
    const staffHtml = await staffViewRes.text();
    assert.ok(staffHtml.includes('2026-12-10'));
    assert.ok(staffHtml.includes('2026-12-11'));
  });

  it('createLab and createWorkstation service edge cases (401, 403, 400)', async () => {
    // Unauthenticated createLab
    await assert.rejects(async () => {
      await createLab('Lab', null);
    }, (err) => err.status === 401);

    // Student role createLab
    await assert.rejects(async () => {
      await createLab('Lab', { id: 1, role: 'student' });
    }, (err) => err.status === 403);

    // Empty lab name
    await assert.rejects(async () => {
      await createLab('', { id: 10, role: 'staff' });
    }, (err) => err.status === 400);

    // Unauthenticated createWorkstation
    await assert.rejects(async () => {
      await createWorkstation({ lab_id: 1, name: 'WS' }, null);
    }, (err) => err.status === 401);

    // Student role createWorkstation
    await assert.rejects(async () => {
      await createWorkstation({ lab_id: 1, name: 'WS' }, { id: 1, role: 'student' });
    }, (err) => err.status === 403);

    // Missing workstation name or lab_id
    await assert.rejects(async () => {
      await createWorkstation({ lab_id: 1, name: '' }, { id: 10, role: 'staff' });
    }, (err) => err.status === 400);

    await assert.rejects(async () => {
      await createWorkstation({ lab_id: null, name: 'WS' }, { id: 10, role: 'staff' });
    }, (err) => err.status === 400);
  });

  it('getAvailableWorkstations with explicit start_time and end_time', async () => {
    const available = await getAvailableWorkstations({
      start_time: '2026-12-20T10:00:00Z',
      end_time: '2026-12-20T12:00:00Z'
    });
    assert.ok(Array.isArray(available));
  });
});
