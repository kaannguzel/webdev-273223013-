import test, { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';

const testDbPath = path.join(process.cwd(), 'test-database-mcp.sqlite');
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

const { sessions } = await import('../src/server.js');

describe('MCP Server Integration & Authorization Tests', () => {
  let studentSessionId;
  let staffSessionId;

  before(() => {
    const db = getDb();
    db.prepare('INSERT OR IGNORE INTO users (id, email, password_hash, role) VALUES (?, ?, ?, ?)').run(
      1, 'mcp_student@university.edu', 'hash', 'student'
    );
    db.prepare('INSERT OR IGNORE INTO users (id, email, password_hash, role) VALUES (?, ?, ?, ?)').run(
      2, 'mcp_staff@university.edu', 'hash', 'staff'
    );

    studentSessionId = crypto.randomBytes(32).toString('hex');
    sessions.set(studentSessionId, { id: 1, email: 'mcp_student@university.edu', role: 'student' });

    staffSessionId = crypto.randomBytes(32).toString('hex');
    sessions.set(staffSessionId, { id: 2, email: 'mcp_staff@university.edu', role: 'staff' });
  });

  async function callMcpTool(toolName, args, sessionId) {
    return new Promise((resolve, reject) => {
      const env = { ...process.env, DB_PATH: testDbPath, NODE_ENV: 'test' };
      if (sessionId) {
        env.MCP_SESSION_ID = sessionId;
      }

      const child = spawn('node', ['mcp-server/server.js'], {
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      let stdoutData = '';
      let stderrData = '';

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        stdoutData += chunk;
      });

      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => {
        stderrData += chunk;
      });

      child.on('exit', (code) => {
        const lines = stdoutData.split('\n').filter(Boolean);
        const replies = lines.map((l) => {
          try { return JSON.parse(l); } catch { return null; }
        }).filter(Boolean);
        resolve({ replies, stderr: stderrData });
      });

      const initMsg = JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test-client', version: '1.0.0' } }
      });

      const notifMsg = JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/initialized'
      });

      const listToolsMsg = JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list'
      });

      const callMsg = JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: toolName,
          arguments: args
        }
      });

      child.stdin.write(initMsg + '\n');
      child.stdin.write(notifMsg + '\n');
      child.stdin.write(listToolsMsg + '\n');
      child.stdin.write(callMsg + '\n');
      child.stdin.end();
    });
  }

  it('1. MCP Protocol handshake and tools/list returns all 5 tools with real descriptions', async () => {
    const { replies } = await callMcpTool('list_lectures', {}, studentSessionId);
    const listReply = replies.find((r) => r.id === 2);
    assert.ok(listReply);
    const tools = listReply.result.tools;
    assert.strictEqual(tools.length, 5);

    const toolNames = tools.map((t) => t.name);
    assert.ok(toolNames.includes('find_lecture'));
    assert.ok(toolNames.includes('list_lectures'));
    assert.ok(toolNames.includes('available_workstations'));
    assert.ok(toolNames.includes('my_bookings'));
    assert.ok(toolNames.includes('book_workstation'));

    for (const tool of tools) {
      assert.ok(typeof tool.description === 'string' && tool.description.length >= 20);
    }
  });

  it('2. available_workstations requires authentication and filters availability', async () => {
    const unauthRes = await callMcpTool('available_workstations', { day: '2026-12-01' }, null);
    const unauthReply = unauthRes.replies.find((r) => r.id === 3);
    assert.strictEqual(unauthReply.result.isError, true);

    const authRes = await callMcpTool('available_workstations', { day: '2026-12-01' }, studentSessionId);
    const authReply = authRes.replies.find((r) => r.id === 3);
    assert.strictEqual(authReply.result.isError, false);
    assert.ok(authReply.result.content[0].text.includes('Workstation'));
  });

  it('3. my_bookings requires student role and lists student bookings', async () => {
    const staffRes = await callMcpTool('my_bookings', {}, staffSessionId);
    const staffReply = staffRes.replies.find((r) => r.id === 3);
    assert.strictEqual(staffReply.result.isError, true);

    const studentRes = await callMcpTool('my_bookings', {}, studentSessionId);
    const studentReply = studentRes.replies.find((r) => r.id === 3);
    assert.strictEqual(studentReply.result.isError, false);
  });

  it('4. book_workstation creates booking and prevents impersonation', async () => {
    const start = new Date(Date.now() + 1000000000).toISOString();
    const end = new Date(Date.now() + 1003600000).toISOString();

    const res = await callMcpTool('book_workstation', {
      workstation_id: 1,
      user_id: 999,
      start_time: start,
      end_time: end,
    }, studentSessionId);

    const reply = res.replies.find((r) => r.id === 3);
    assert.strictEqual(reply.result.isError, false);

    const db = getDb();
    const booking = db.prepare('SELECT * FROM bookings WHERE workstation_id = ? ORDER BY id DESC LIMIT 1').get(1);
    assert.ok(booking);
    assert.strictEqual(booking.user_id, 1);
    assert.notStrictEqual(booking.user_id, 999);
  });

  it('5. R4: book_workstation returns the existing MCP error for a booking conflict', async () => {
    const start = new Date(Date.now() + 2000000000).toISOString();
    const end = new Date(Date.now() + 2003600000).toISOString();

    const first = await callMcpTool('book_workstation', {
      workstation_id: 2,
      start_time: start,
      end_time: end,
    }, studentSessionId);
    assert.strictEqual(first.replies.find((r) => r.id === 3).result.isError, false);

    const overlapStart = new Date(new Date(start).getTime() + 1800000).toISOString();
    const overlapEnd = new Date(new Date(end).getTime() + 1800000).toISOString();

    const res = await callMcpTool('book_workstation', {
      workstation_id: 2,
      start_time: overlapStart,
      end_time: overlapEnd,
    }, studentSessionId);

    const reply = res.replies.find((r) => r.id === 3);
    assert.strictEqual(reply.result.isError, true);
    assert.deepStrictEqual(reply.result.content, [
      { type: 'text', text: 'Booking overlaps with an existing booking' },
    ]);
  });
});
