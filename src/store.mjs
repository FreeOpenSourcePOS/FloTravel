import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const schemaVersion = 2;
// Parents come before the tables that reference them. Sessions are never backed up.
const originalTables = ['agency', 'staff', 'customers', 'bookings', 'invoices', 'sequences', 'payments', 'activity'];
const backupTables = [...originalTables, 'credit_notes', 'reversals'];

export function openStore(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS agency (
      id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL,
      jurisdiction TEXT NOT NULL, registration TEXT NOT NULL, address TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS staff (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL, role TEXT NOT NULL, accent TEXT, mode TEXT NOT NULL DEFAULT 'system'
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, staff_id INTEGER NOT NULL REFERENCES staff(id), expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL,
      phone TEXT NOT NULL, address TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id),
      assignee INTEGER REFERENCES staff(id), stage TEXT NOT NULL, service TEXT NOT NULL,
      market TEXT NOT NULL, route TEXT NOT NULL, departure TEXT NOT NULL,
      passengers TEXT NOT NULL, reference TEXT NOT NULL, supplier TEXT NOT NULL,
      supplier_ref TEXT NOT NULL, supplier_cost INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id),
      number TEXT NOT NULL UNIQUE, issued_on TEXT NOT NULL, currency TEXT NOT NULL,
      snapshot TEXT NOT NULL, total INTEGER NOT NULL CHECK (total > 0)
    );
    CREATE TABLE IF NOT EXISTS sequences (
      period TEXT PRIMARY KEY, value INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      amount INTEGER NOT NULL CHECK (amount > 0), method TEXT NOT NULL, reference TEXT NOT NULL,
      request_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS activity (
      id INTEGER PRIMARY KEY, staff_id INTEGER NOT NULL REFERENCES staff(id),
      action TEXT NOT NULL, subject TEXT NOT NULL, created_at TEXT NOT NULL
    );
  `);
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version < 1) {
    db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE staff ADD COLUMN active INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE customers ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
      PRAGMA user_version = 1;
      COMMIT;
    `);
  }
  if (version < 2) {
    // Rebuilds invoices so that a booking can be invoiced again after its invoice is cancelled.
    db.exec(`
      PRAGMA foreign_keys = OFF;
      BEGIN IMMEDIATE;
      CREATE TABLE invoices_new (
        id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id),
        number TEXT NOT NULL UNIQUE, issued_on TEXT NOT NULL, currency TEXT NOT NULL,
        snapshot TEXT NOT NULL, total INTEGER NOT NULL CHECK (total > 0),
        cancelled_at TEXT, cancel_reason TEXT
      );
      INSERT INTO invoices_new (id, booking_id, number, issued_on, currency, snapshot, total)
        SELECT id, booking_id, number, issued_on, currency, snapshot, total FROM invoices;
      DROP TABLE invoices;
      ALTER TABLE invoices_new RENAME TO invoices;
      CREATE UNIQUE INDEX active_invoice ON invoices(booking_id) WHERE cancelled_at IS NULL;
      CREATE TABLE credit_notes (
        id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id),
        number TEXT NOT NULL UNIQUE, issued_on TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
        reason TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE
      );
      CREATE TABLE reversals (
        id INTEGER PRIMARY KEY, payment_id INTEGER NOT NULL REFERENCES payments(id),
        amount INTEGER NOT NULL CHECK (amount > 0), reason TEXT NOT NULL,
        request_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
      );
      PRAGMA user_version = 2;
      COMMIT;
      PRAGMA foreign_keys = ON;
    `);
  }
  const columns = table => db.prepare(`PRAGMA main.table_info(${table})`).all().map(column => column.name).join(',');
  return {
    get: (sql, ...params) => db.prepare(sql).get(...params),
    all: (sql, ...params) => db.prepare(sql).all(...params),
    run: (sql, ...params) => db.prepare(sql).run(...params),
    transaction(callback) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = callback();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    backup(target) {
      db.prepare('VACUUM INTO ?').run(target);
      chmodSync(target, 0o600);
      const copy = new DatabaseSync(target);
      try { copy.exec('PRAGMA secure_delete = ON; DELETE FROM sessions;'); }
      finally { copy.close(); }
    },
    // Replaces every record with those in a file that checkBackup has accepted.
    restore(source) {
      db.prepare('ATTACH ? AS backup').run(source);
      try {
        this.transaction(() => {
          for (const table of ['sessions', ...backupTables.toReversed()]) db.exec(`DELETE FROM main.${table}`);
          for (const table of backupTables) {
            const names = columns(table);
            db.exec(`INSERT INTO main.${table} (${names}) SELECT ${names} FROM backup.${table}`);
          }
        });
      } finally { db.exec('DETACH backup'); }
    },
    close: () => db.close(),
  };
}

// Returns a problem to show the user, or null. Upgrades backups made by older versions in place.
export function checkBackup(file, jurisdictions) {
  const invalid = 'This file is not a valid FloTravel backup.';
  let db;
  let store;
  try {
    db = new DatabaseSync(file);
    const names = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(table => table.name);
    if (!originalTables.every(table => names.includes(table))) return invalid;
    if (db.prepare('PRAGMA user_version').get().user_version > schemaVersion) {
      return 'This backup was made by a newer version of FloTravel. Update FloTravel, then try again.';
    }
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').get()) return 'This backup is damaged and cannot be restored.';
    db.close();
    db = null;

    store = openStore(file);
    const expected = openStore(':memory:');
    try {
      for (const table of backupTables) {
        const names = expected.all(`PRAGMA table_info(${table})`).map(column => `"${table}"."${column.name}"`);
        store.get(`SELECT ${names.join(',')} FROM ${table} LIMIT 1`);
      }
    } finally { expected.close(); }
    const agency = store.get('SELECT jurisdiction FROM agency WHERE id = 1');
    const owner = store.get("SELECT id FROM staff WHERE role = 'owner' AND active = 1");
    return agency && owner && jurisdictions.includes(agency.jurisdiction) ? null : invalid;
  } catch {
    return invalid;
  } finally {
    db?.close();
    store?.close();
  }
}
