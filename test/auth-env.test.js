import test, { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

const testDbPath = path.join(process.cwd(), 'test-database-auth-env.sqlite');
if (fs.existsSync(testDbPath)) {
  fs.unlinkSync(testDbPath);
}
process.env.DB_PATH = testDbPath;
process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = 'test-secret-value';

const { validateEnv, app, signSessionId } = await import('../src/server.js');
const { initDb, getDb } = await import('../src/db.js');
initDb();

const sessionsMigrationPath = path.join(process.cwd(), 'migrations', '003_sessions.sql');
if (fs.existsSync(sessionsMigrationPath)) {
  getDb().exec(fs.readFileSync(sessionsMigrationPath, 'utf8'));
}

describe('Environment & Session Validation Tests', () => {
  it('AC-ENV-1: validateEnv throws an error when SESSION_SECRET is missing', () => {
    const originalSecret = process.env.SESSION_SECRET;
    delete process.env.SESSION_SECRET;
    try {
      assert.throws(() => {
        validateEnv();
      }, /SESSION_SECRET/);
    } finally {
      process.env.SESSION_SECRET = originalSecret;
    }
  });

  it('AC-ENV-2: tampered session cookie is rejected and redirects to login', async () => {
    // Start express app request helper (using node's built-in fetch via app.listen or test server)
    // Actually, we can use express server listening on a random port or app callback with node fetch if supported,
    // or test app via listening on a test port.
    const server = app.listen(0);
    const port = server.address().port;
    const baseUrl = `http://localhost:${port}`;

    try {
      // Create a valid session ID in db
      const rawSessionId = 'somevalidsessionid123456';
      const db = getDb();
      db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').run(
        rawSessionId, 1, new Date(Date.now() + 86400000).toISOString()
      );

      // Construct a tampered cookie (valid session id but wrong signature or malformed)
      const tamperedCookie = `sessionId=${rawSessionId}.invalidsignature`;

      const res = await fetch(`${baseUrl}/workstations`, {
        headers: { Cookie: tamperedCookie },
        redirect: 'manual'
      });

      // Should be redirected to /login because cookie signature verification failed
      assert.strictEqual(res.status, 302);
      assert.strictEqual(res.headers.get('location'), '/login');
    } finally {
      server.close();
    }
  });
});
