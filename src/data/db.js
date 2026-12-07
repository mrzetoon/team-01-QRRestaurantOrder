// C9 Data Store — relational schema (ADR-04).
// Deviation from P2 (declared in P3 §3.3): SQLite through Node's built-in node:sqlite
// instead of managed PostgreSQL, so the system runs from a clean clone with no database
// server. The schema is plain SQL and every multi-row change runs in one transaction.
'use strict';
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('staff', 'manager'))
);
CREATE TABLE IF NOT EXISTS restaurant (
  id   INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tables (
  id      INTEGER PRIMARY KEY,
  number  INTEGER NOT NULL UNIQUE,
  label   TEXT NOT NULL,
  token   TEXT NOT NULL UNIQUE,
  active  INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS table_sessions (
  id         INTEGER PRIMARY KEY,
  table_id   INTEGER NOT NULL REFERENCES tables(id),
  opened_at  TEXT NOT NULL,
  closed_at  TEXT
);
CREATE TABLE IF NOT EXISTS categories (
  id       INTEGER PRIMARY KEY,
  name     TEXT NOT NULL,
  name_es  TEXT,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS items (
  id             INTEGER PRIMARY KEY,
  category_id    INTEGER NOT NULL REFERENCES categories(id),
  name           TEXT NOT NULL,
  name_es        TEXT,
  description    TEXT NOT NULL DEFAULT '',
  description_es TEXT,
  price_cents    INTEGER NOT NULL CHECK (price_cents >= 0),
  allergens      TEXT NOT NULL DEFAULT '',
  available      INTEGER NOT NULL DEFAULT 1,
  deleted        INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS item_options (
  id          INTEGER PRIMARY KEY,
  item_id     INTEGER NOT NULL REFERENCES items(id),
  group_name  TEXT NOT NULL,
  name        TEXT NOT NULL,
  name_es     TEXT,
  price_delta_cents INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS cart_lines (
  id          INTEGER PRIMARY KEY,
  session_id  INTEGER NOT NULL REFERENCES table_sessions(id),
  item_id     INTEGER NOT NULL REFERENCES items(id),
  option_ids  TEXT NOT NULL DEFAULT '[]',
  quantity    INTEGER NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  added_at    TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id             INTEGER PRIMARY KEY,
  number         INTEGER NOT NULL UNIQUE,
  session_id     INTEGER NOT NULL REFERENCES table_sessions(id),
  table_id       INTEGER NOT NULL REFERENCES tables(id),
  status         TEXT NOT NULL,
  submission_key TEXT NOT NULL UNIQUE,
  created_at     TEXT NOT NULL,
  cancel_reason  TEXT,
  paid           INTEGER NOT NULL DEFAULT 0,
  payment_id     INTEGER REFERENCES payments(id)
);
CREATE TABLE IF NOT EXISTS order_lines (
  id               INTEGER PRIMARY KEY,
  order_id         INTEGER NOT NULL REFERENCES orders(id),
  item_id          INTEGER NOT NULL REFERENCES items(id),
  item_name        TEXT NOT NULL,
  options_text     TEXT NOT NULL DEFAULT '',
  quantity         INTEGER NOT NULL,
  note             TEXT NOT NULL DEFAULT '',
  unit_price_cents INTEGER NOT NULL,
  cancelled        INTEGER NOT NULL DEFAULT 0,
  cancel_reason    TEXT
);
CREATE TABLE IF NOT EXISTS status_changes (
  id        INTEGER PRIMARY KEY,
  order_id  INTEGER NOT NULL REFERENCES orders(id),
  from_status TEXT,
  to_status TEXT NOT NULL,
  at        TEXT NOT NULL,
  user_id   INTEGER REFERENCES users(id),
  reason    TEXT
);
CREATE TABLE IF NOT EXISTS payments (
  id            INTEGER PRIMARY KEY,
  session_id    INTEGER NOT NULL REFERENCES table_sessions(id),
  checkout_id   TEXT NOT NULL UNIQUE,
  amount_cents  INTEGER NOT NULL,
  order_ids     TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'DECLINED', 'CANCELLED')),
  gateway_ref   TEXT,
  created_at    TEXT NOT NULL,
  completed_at  TEXT
);
CREATE TABLE IF NOT EXISTS alerts (
  id        INTEGER PRIMARY KEY,
  kind      TEXT NOT NULL,
  table_number INTEGER NOT NULL,
  amount_cents INTEGER,
  message   TEXT NOT NULL,
  at        TEXT NOT NULL,
  dismissed INTEGER NOT NULL DEFAULT 0
);
`;

function openDatabase(file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}

// Runs fn inside one transaction (ADR-04): all of it is saved, or none of it.
function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { openDatabase, transaction, SCHEMA };
