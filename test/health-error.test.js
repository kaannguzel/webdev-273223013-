import test, { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

const testDbPath = path.join(process.cwd(), 'test-database-health.sqlite');
if (fs.existsSync(testDbPath)) {
  fs.unlinkSync(testDbPath);
}
process.env.DB_PATH = testDbPath;
process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = 'test-session-secret';

const { app } = await import('../src/server.js');
const { initDb, getDb } = await import('../src/db.js');
initDb();

const sessionsMigrationPath = path.join(process.cwd(), 'migrations', '003_sessions.sql');
if (fs.existsSync(sessionsMigrationPath)) {
  getDb().exec(fs.readFileSync(sessionsMigrationPath, 'utf8'));
}

const { checkDatabaseHealth } = await import('../src/services/health.js');

let server;
let baseUrl;

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      baseUrl = `http://localhost:${server.address().port}`;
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

describe('Health and Error Handling Tests', () => {
  afterEach(() => {
    delete global.mockPing;
    delete process.env.HEALTH_TIMEOUT_MS;
  });

  it('checkDatabaseHealth returns connected when ping succeeds', async () => {
    const result = await checkDatabaseHealth({
      ping: async () => true
    });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.database, 'connected');
  });

  it('checkDatabaseHealth returns unavailable when ping throws an error', async () => {
    const result = await checkDatabaseHealth({
      ping: async () => { throw new Error('DB down'); }
    });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.database, 'unavailable');
  });

  it('checkDatabaseHealth returns unavailable on timeout', async () => {
    const result = await checkDatabaseHealth({
      timeoutMs: 50,
      ping: async () => new Promise((resolve) => setTimeout(resolve, 200))
    });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.database, 'unavailable');
  });

  it('checkDatabaseHealth supports single-flight probe for concurrent requests', async () => {
    let callCount = 0;
    const slowPing = async () => {
      callCount++;
      await new Promise((resolve) => setTimeout(resolve, 50));
      return true;
    };

    const p1 = checkDatabaseHealth({ ping: slowPing });
    const p2 = checkDatabaseHealth({ ping: slowPing });

    const [r1, r2] = await Promise.all([p1, p2]);
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(r2.ok, true);
    assert.strictEqual(callCount, 1); // Only one query executed due to single-flight probe
  });

  it('GET /health returns 200 when database is healthy', async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.status, 'ok');
    assert.strictEqual(data.database, 'connected');
  });

  it('GET /health does not require authentication', async () => {
    const res = await fetch(`${baseUrl}/health`, {
      headers: { Cookie: '' }
    });
    assert.strictEqual(res.status, 200);
  });

  it('HTTP integration test: GET /health returns 503 when database fails', async () => {
    global.mockPing = async () => {
      throw new Error('Connection refused');
    };

    const res = await fetch(`${baseUrl}/health`);
    assert.strictEqual(res.status, 503);
    const data = await res.json();
    assert.strictEqual(data.status, 'error');
    assert.strictEqual(data.database, 'unavailable');
  });

  it('HTTP integration test: GET /health returns 503 on database timeout', async () => {
    process.env.HEALTH_TIMEOUT_MS = '50';
    global.mockPing = async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return true;
    };

    const res = await fetch(`${baseUrl}/health`);
    assert.strictEqual(res.status, 503);
    const data = await res.json();
    assert.strictEqual(data.status, 'error');
    assert.strictEqual(data.database, 'unavailable');
  });

  it('Centralized error handler sanitizes unexpected internal server errors (500)', async () => {
    const res = await fetch(`${baseUrl}/error-trigger`, {
      headers: { Accept: 'application/json' }
    });
    assert.strictEqual(res.status, 500);
    const data = await res.json();
    assert.strictEqual(data.error, 'Internal Server Error');
    // Ensure secrets / connection strings / stack traces are NOT leaked
    assert.strictEqual(data.error.includes('secretpassword'), false);
    assert.strictEqual(data.error.includes('neon.tech'), false);
  });
});
