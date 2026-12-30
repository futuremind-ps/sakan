import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Db = DatabaseSync;
const MIGRATIONS: string[] = [`
CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
 slug TEXT UNIQUE NOT NULL, city TEXT DEFAULT '', currency TEXT DEFAULT 'ILS',
 late_fee_type TEXT DEFAULT 'none', late_fee_value INTEGER DEFAULT 0, late_fee_cap INTEGER DEFAULT 0, grace_days INTEGER DEFAULT 5,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE properties (id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id), name TEXT NOT NULL,
 city TEXT DEFAULT '', area TEXT DEFAULT '', address TEXT DEFAULT '', notes TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE units (id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL, property_id INTEGER NOT NULL REFERENCES properties(id),
 name TEXT NOT NULL, floor INTEGER DEFAULT 0, rooms REAL DEFAULT 0, baths INTEGER DEFAULT 1, area_sqm REAL DEFAULT 0,
 asking_rent_minor INTEGER DEFAULT 0, status TEXT DEFAULT 'vacant', notes TEXT DEFAULT '');
CREATE TABLE tenants (id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL, name TEXT NOT NULL, phone TEXT DEFAULT '',
 phone_norm TEXT DEFAULT '', email TEXT DEFAULT '', id_last4 TEXT DEFAULT '', notes TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE leases (id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL, code TEXT UNIQUE NOT NULL,
 unit_id INTEGER NOT NULL REFERENCES units(id), tenant_id INTEGER NOT NULL REFERENCES tenants(id),
 start_date TEXT NOT NULL, end_date TEXT NOT NULL, annual_rent_minor INTEGER NOT NULL, deposit_minor INTEGER DEFAULT 0,
 frequency TEXT DEFAULT 'monthly', installments_count INTEGER DEFAULT 12, escalation_pct REAL DEFAULT 0,
 status TEXT DEFAULT 'active', documents_json TEXT DEFAULT '{}', termination_json TEXT, renewed_from_id INTEGER,
 notes TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE installments (id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL, lease_id INTEGER NOT NULL REFERENCES leases(id),
 seq INTEGER NOT NULL, due_date TEXT NOT NULL, amount_minor INTEGER NOT NULL);
CREATE TABLE payments (id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL, lease_id INTEGER NOT NULL REFERENCES leases(id),
 installment_id INTEGER, amount_minor INTEGER NOT NULL, paid_date TEXT NOT NULL, method TEXT DEFAULT 'cash',
 cheque_number TEXT DEFAULT '', bank TEXT DEFAULT '', cheque_date TEXT DEFAULT '', cheque_status TEXT,
 receipt_code TEXT UNIQUE NOT NULL, notes TEXT DEFAULT '', voided INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE expenses (id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL, property_id INTEGER NOT NULL, unit_id INTEGER,
 category TEXT DEFAULT 'صيانة', amount_minor INTEGER NOT NULL, expense_date TEXT NOT NULL, notes TEXT DEFAULT '');
CREATE TABLE maintenance (id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL, unit_id INTEGER NOT NULL, lease_id INTEGER,
 title TEXT NOT NULL, description TEXT DEFAULT '', priority TEXT DEFAULT 'normal', status TEXT DEFAULT 'open',
 reported_by TEXT DEFAULT 'owner', assignee TEXT DEFAULT '', cost_minor INTEGER DEFAULT 0,
 due_date TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP, resolved_at TEXT);
CREATE TABLE notifications (id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL, channel TEXT DEFAULT 'log',
 recipient TEXT DEFAULT '', message TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE audit_log (id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL, action TEXT NOT NULL, detail TEXT DEFAULT '',
 created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX idx_units_owner ON units(owner_id); CREATE INDEX idx_leases_owner ON leases(owner_id);
CREATE INDEX idx_inst_lease ON installments(lease_id); CREATE INDEX idx_pay_lease ON payments(lease_id);
`];

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)');
  const row = db.prepare('SELECT COALESCE(MAX(version),0) AS v FROM schema_migrations').get() as { v: number };
  for (let i = row.v; i < MIGRATIONS.length; i++) {
    db.exec('BEGIN'); try { db.exec(MIGRATIONS[i]); db.prepare('INSERT INTO schema_migrations VALUES (?)').run(i + 1); db.exec('COMMIT'); }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  return db;
}
export function audit(db: Db, ownerId: number, action: string, detail = ''): void {
  db.prepare('INSERT INTO audit_log (owner_id,action,detail) VALUES (?,?,?)').run(ownerId, action, detail);
}
export function notify(db: Db, ownerId: number, recipient: string, message: string): void {
  db.prepare('INSERT INTO notifications (owner_id,recipient,message) VALUES (?,?,?)').run(ownerId, recipient, message);
}
