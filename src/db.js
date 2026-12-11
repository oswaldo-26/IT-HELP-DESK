'use strict';
/**
 * SQLite data layer built on sql.js (SQLite compiled to WebAssembly).
 *
 * Why sql.js instead of a native driver? It needs no C++ compilation, so
 * `npm install` works on any host (Hostinger shared/cloud Node.js hosting
 * included). The database lives in memory and is written to a single .db file
 * after every change, using an atomic write (temp file + rename).
 */
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

let SQL = null;
let db = null;
let dbFile = null;
let txDepth = 0;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT    NOT NULL,
  email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT    NOT NULL,
  role          TEXT    NOT NULL CHECK (role IN ('staff','technician','head')),
  department    TEXT,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS tickets (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  title             TEXT NOT NULL,
  description       TEXT NOT NULL,
  category          TEXT NOT NULL,
  priority          TEXT NOT NULL CHECK (priority IN ('low','medium','high','critical')),
  status            TEXT NOT NULL CHECK (status IN ('open','assigned','in_progress','on_hold','resolved','closed')),
  requester_id      INTEGER NOT NULL REFERENCES users(id),
  assignee_id       INTEGER REFERENCES users(id),
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  assigned_at       TEXT,
  first_response_at TEXT,
  resolved_at       TEXT,
  closed_at         TEXT,
  response_due_at   TEXT NOT NULL,
  resolution_due_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tickets_status   ON tickets(status);
CREATE INDEX IF NOT EXISTS idx_tickets_assignee ON tickets(assignee_id);
CREATE INDEX IF NOT EXISTS idx_tickets_requester ON tickets(requester_id);

CREATE TABLE IF NOT EXISTS ticket_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id   INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  actor_id    INTEGER REFERENCES users(id),
  action      TEXT NOT NULL,
  from_status TEXT,
  to_status   TEXT,
  note        TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_history_ticket ON ticket_history(ticket_id);

CREATE TABLE IF NOT EXISTS audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id    INTEGER REFERENCES users(id),
  action      TEXT NOT NULL,
  target_id   INTEGER REFERENCES users(id),
  detail      TEXT,
  created_at  TEXT NOT NULL
);
`;

function clean(params) {
  if (params === undefined) return [];
  const list = Array.isArray(params) ? params : [params];
  return list.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));
}

function ensureOpen() {
  if (!db) throw new Error('Database not initialised. Call db.init() first.');
}

/** Write the in-memory database to disk (skipped for :memory: and inside transactions). */
function persist() {
  if (!dbFile || txDepth > 0) return;
  const data = db.export();
  // db.export() resets pragmas, so switch foreign keys back on.
  db.run('PRAGMA foreign_keys = ON');
  const tmp = `${dbFile}.tmp`;
  fs.writeFileSync(tmp, Buffer.from(data));
  fs.renameSync(tmp, dbFile);
}

/**
 * Open (or create) the database. Async because loading the WebAssembly
 * module is asynchronous; every query afterwards is synchronous.
 */
async function init(file) {
  if (!SQL) SQL = await initSqlJs();
  if (db) db.close();
  txDepth = 0;

  if (file && file !== ':memory:') {
    dbFile = path.resolve(file);
    fs.mkdirSync(path.dirname(dbFile), { recursive: true });
    const existing = fs.existsSync(dbFile) ? fs.readFileSync(dbFile) : null;
    db = new SQL.Database(existing);
  } else {
    dbFile = null;
    db = new SQL.Database();
  }

  db.run('PRAGMA foreign_keys = ON');
  db.exec(SCHEMA);
  persist();
  return module.exports;
}

function all(sql, params) {
  ensureOpen();
  const stmt = db.prepare(sql);
  try {
    stmt.bind(clean(params));
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

function get(sql, params) {
  return all(sql, params)[0] || null;
}

function run(sql, params) {
  ensureOpen();
  db.run(sql, clean(params));
  const changes = db.getRowsModified();
  const lastId = db.exec('SELECT last_insert_rowid()')[0].values[0][0];
  persist();
  return { changes, lastId };
}

/** Run fn inside a transaction; rolls back if fn throws. Supports nesting. */
function transaction(fn) {
  ensureOpen();
  if (txDepth > 0) return fn();
  db.run('BEGIN');
  txDepth = 1;
  try {
    const result = fn();
    db.run('COMMIT');
    txDepth = 0;
    persist();
    return result;
  } catch (err) {
    try {
      db.run('ROLLBACK');
    } catch (_) {
      /* already rolled back */
    }
    txDepth = 0;
    throw err;
  }
}

function close() {
  if (db) {
    persist();
    db.close();
    db = null;
  }
}

function filePath() {
  return dbFile;
}

module.exports = { init, all, get, run, transaction, close, filePath };
