import pkg from 'pg';
const { Pool } = pkg;
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';

const isTest = process.env.NODE_ENV === 'test' || process.env.NODE_ENV === 'testing';
const isProduction = process.env.NODE_ENV === 'production';

if (isProduction && !process.env.DATABASE_URL) {
  console.error('FATAL: DATABASE_URL environment variable is required in production.');
  process.exit(1);
}

let db = null;
let pool = null;

function createPostgresPool(connectionString, variableName) {
  let url;
  try {
    url = new URL(connectionString);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname) throw new Error();
  } catch {
    throw new Error(`${variableName} must be a PostgreSQL connection URL`);
  }
  for (const option of ['ssl', 'sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'uselibpqcompat', 'host', 'port']) {
    url.searchParams.delete(option);
  }
  const connection = new Pool({
    connectionString: url.toString(),
    connectionTimeoutMillis: 10000,
    ssl: { rejectUnauthorized: true },
  });
  connection.on('error', () => console.error('An idle PostgreSQL connection was lost.'));
  return connection;
}

const runPgTests = process.env.RUN_PG_TESTS === 'true';
const testDbUrl = process.env.TEST_DATABASE_URL;
const prodDbUrl = process.env.DATABASE_URL;

function normalizeDbUrl(urlStr) {
  if (!urlStr) return null;
  try {
    const u = new URL(urlStr);
    return {
      host: u.hostname.toLowerCase().replace(/-pooler\./, '.').replace(/\.$/, ''),
      port: u.port || '5432',
      pathname: decodeURIComponent(u.pathname),
    };
  } catch {
    return null;
  }
}

if (runPgTests) {
  if (!isTest) {
    console.error('FATAL: NODE_ENV must be set to "test" when RUN_PG_TESTS=true.');
    process.exit(1);
  }
  if (!testDbUrl) {
    console.error('FATAL: TEST_DATABASE_URL environment variable is required when RUN_PG_TESTS=true.');
    process.exit(1);
  }
  if (prodDbUrl) {
    const testNorm = normalizeDbUrl(testDbUrl);
    const prodNorm = normalizeDbUrl(prodDbUrl);
    if (testNorm && prodNorm && testNorm.host === prodNorm.host && testNorm.port === prodNorm.port && testNorm.pathname === prodNorm.pathname) {
      console.error('FATAL: TEST_DATABASE_URL targets the same database instance as production DATABASE_URL.');
      process.exit(1);
    }
  }
  pool = createPostgresPool(testDbUrl, 'TEST_DATABASE_URL');
} else if (!isTest && prodDbUrl) {
  pool = createPostgresPool(prodDbUrl, 'DATABASE_URL');
} else {
  const dbPath = process.env.DB_PATH || (isTest ? ':memory:' : path.join(process.cwd(), 'database.sqlite'));
  const dbDir = path.dirname(dbPath);
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }
  db = new DatabaseSync(dbPath);
}

export function initDb() {
  if (pool) {
    return (async () => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock($1)', [987654321]);

        for (const migration of ['001_init.sql', '002_bookings.sql', '003_sessions.sql', '004_google_sign_in.sql']) {
          const sql = fs.readFileSync(path.join(process.cwd(), 'migrations', 'pg', migration), 'utf8');
          await client.query(sql);
        }

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    })();
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'student'
    );

    CREATE TABLE IF NOT EXISTS labs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workstations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lab_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      FOREIGN KEY (lab_id) REFERENCES labs(id)
    );
  `);

  const bookingsMigrationPath = path.join(process.cwd(), 'migrations', '002_bookings.sql');
  if (fs.existsSync(bookingsMigrationPath)) {
    db.exec(fs.readFileSync(bookingsMigrationPath, 'utf8'));
  }
  const sessionsMigrationPath = path.join(process.cwd(), 'migrations', '003_sessions.sql');
  if (fs.existsSync(sessionsMigrationPath)) {
    db.exec(fs.readFileSync(sessionsMigrationPath, 'utf8'));
  }

  // Existing SQLite files need the new column exactly once, including on concurrent starts.
  db.exec('BEGIN IMMEDIATE');
  try {
    const columns = db.prepare('PRAGMA table_info(users)').all();
    if (!columns.some(column => column.name === 'google_subject')) {
      db.exec(fs.readFileSync(path.join(process.cwd(), 'migrations', '004_google_sign_in.sql'), 'utf8'));
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  const userCountStmt = db.prepare('SELECT COUNT(*) as count FROM users');
  const userCount = userCountStmt.get().count;

  if (userCount === 0) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync('password123', salt, 64).toString('hex');
    const password_hash = `${salt}:${hash}`;

    const insertUser = db.prepare('INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)');
    insertUser.run('student@university.edu', password_hash, 'student');

    const insertLab = db.prepare('INSERT INTO labs (name) VALUES (?)');
    const labResult = insertLab.run('Lab A');
    const labId = labResult.lastInsertRowid;

    const insertWs = db.prepare('INSERT INTO workstations (lab_id, name) VALUES (?, ?)');
    insertWs.run(labId, 'Workstation 1');
    insertWs.run(labId, 'Workstation 2');
  }
}

export function getDb() {
  if (pool) {
    return pool;
  }
  return db;
}

export function isPostgres() {
  return Boolean(pool);
}

export async function all(sql, params = []) {
  if (pool) {
    let i = 1;
    const pgSql = sql.replace(/\?/g, () => `$${i++}`);
    const res = await pool.query(pgSql, params);
    return res.rows;
  } else {
    const stmt = db.prepare(sql);
    return stmt.all(...params);
  }
}

export async function get(sql, params = []) {
  if (pool) {
    let i = 1;
    const pgSql = sql.replace(/\?/g, () => `$${i++}`);
    const res = await pool.query(pgSql, params);
    return res.rows[0] || null;
  } else {
    const stmt = db.prepare(sql);
    return stmt.get(...params) || null;
  }
}

export async function run(sql, params = []) {
  if (pool) {
    let i = 1;
    const pgSql = sql.replace(/\?/g, () => `$${i++}`);
    const res = await pool.query(pgSql, params);
    const insertId = res.rows && res.rows[0] && (res.rows[0].id !== undefined) ? res.rows[0].id : null;
    return {
      lastInsertRowid: insertId,
      rowCount: res.rowCount,
      rows: res.rows
    };
  } else {
    const stmt = db.prepare(sql);
    const result = stmt.run(...params);
    return {
      lastInsertRowid: result.lastInsertRowid,
      rowCount: result.changes,
      changes: result.changes
    };
  }
}
