'use strict';

/* SQLite-backed store with one-time imports from legacy JSON files/KV documents. */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
let DatabaseSync;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch (error) {
  throw new Error('NousLink requires Node.js 22.13+ with built-in node:sqlite. Original data files were not changed.');
}

const APP_ROOT = path.resolve(process.env.NOUSBRIDGE_APP_DIR || path.join(__dirname, '..'));
const DEFAULT_DATA_ROOT = process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, 'NousLink', 'data')
  : path.join(os.homedir(), '.local', 'share', 'NousLink', 'data');
const ROOT = path.resolve(process.env.NOUSBRIDGE_DATA_DIR || DEFAULT_DATA_ROOT);
const DB_FILE = path.join(ROOT, 'nouslink.sqlite');
const APP_FILES = new Set(['config.json']);
const RECORD_DOCUMENTS = new Set(['api-keys.json', 'accounts.json', 'usage.json', 'payments.json', 'webhook-events.json', 'registration-events.json', 'online-users.json']);
const LEGACY_FILES = [
  'api-keys.json', 'accounts.json', 'usage.json', 'payments.json',
  'webhook-events.json', 'registration-events.json', 'online-users.json'
];
const LEGACY_SECRET_FILES = ['nous-session.json', 'connect-key.json', 'connect-details.html', 'connect-data.json'];

fs.mkdirSync(ROOT, { recursive: true, mode: 0o700 });
if (process.platform === 'win32') {
  try {
    const user = execFileSync('whoami.exe', [], { encoding: 'utf8' }).trim();
    execFileSync('icacls.exe', [ROOT, '/inheritance:r', '/grant:r', `${user}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F'], { stdio: 'ignore' });
  } catch (error) {
    throw new Error('Cannot restrict access to the private NousLink data directory: ' + error.message);
  }
}
const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
db.exec('CREATE TABLE IF NOT EXISTS kv (name TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID');
db.exec('CREATE TABLE IF NOT EXISTS metadata (name TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID');
db.exec(`CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp TEXT NOT NULL,
  action TEXT NOT NULL,
  address TEXT NOT NULL,
  key_id TEXT,
  plan TEXT,
  enabled INTEGER
)`);
db.exec(`CREATE TABLE IF NOT EXISTS document_records (
  document TEXT NOT NULL,
  record_key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY(document, record_key)
) WITHOUT ROWID`);
const schemaVersion = db.prepare('SELECT value FROM metadata WHERE name = ?').get('schema-version');
if (schemaVersion && Number(schemaVersion.value) > 2) throw new Error('Database schema is newer than this NousLink version');
if (!schemaVersion) db.prepare('INSERT INTO metadata(name, value) VALUES(?, ?)').run('schema-version', '2');
else if (Number(schemaVersion.value) < 2) db.prepare('UPDATE metadata SET value = ? WHERE name = ?').run('2', 'schema-version');

const getStatement = db.prepare('SELECT value FROM kv WHERE name = ?');
const setStatement = db.prepare('INSERT INTO kv(name, value) VALUES(?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value');
const deleteStatement = db.prepare('DELETE FROM kv WHERE name = ?');
let transactionDepth = 0;

function file(name) {
  return path.join(APP_FILES.has(name) ? APP_ROOT : ROOT, name);
}

function importLegacyJson() {
  const marker = db.prepare('SELECT value FROM metadata WHERE name = ?').get('legacy-json-import-v1');
  if (marker) return;

  const existing = [...LEGACY_FILES, ...LEGACY_SECRET_FILES].filter(name => fs.existsSync(path.join(APP_ROOT, name)));
  if (existing.length) {
    const backupDir = path.join(ROOT, 'backups');
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const snapshotDir = path.join(backupDir, 'legacy-' + stamp);
    fs.mkdirSync(snapshotDir, { recursive: true, mode: 0o700 });

    transaction(() => {
      for (const name of existing) {
        const source = path.join(APP_ROOT, name);
        fs.copyFileSync(source, path.join(snapshotDir, name), fs.constants.COPYFILE_EXCL);
        if (LEGACY_SECRET_FILES.includes(name)) {
          const destination = path.join(ROOT, name);
          if (!fs.existsSync(destination)) fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
        } else {
          const parsed = JSON.parse(fs.readFileSync(source, 'utf8'));
          if (!getStatement.get(name)) setStatement.run(name, JSON.stringify(parsed));
        }
      }
      db.prepare('INSERT INTO metadata(name, value) VALUES(?, ?)').run('legacy-json-import-v1', new Date().toISOString());
    });
  } else {
    db.prepare('INSERT INTO metadata(name, value) VALUES(?, ?)').run('legacy-json-import-v1', new Date().toISOString());
  }
}

function transaction(callback) {
  const level = transactionDepth;
  const savepoint = 'nouslink_' + level;
  if (level === 0) db.exec('BEGIN IMMEDIATE');
  else db.exec('SAVEPOINT ' + savepoint);
  transactionDepth = level + 1;
  try {
    const result = callback();
    if (result && typeof result.then === 'function') throw new TypeError('SQLite transactions must be synchronous');
    if (level === 0) db.exec('COMMIT');
    else db.exec('RELEASE SAVEPOINT ' + savepoint);
    transactionDepth = level;
    return result;
  } catch (error) {
    try {
      if (level === 0) db.exec('ROLLBACK');
      else db.exec('ROLLBACK TO SAVEPOINT ' + savepoint + '; RELEASE SAVEPOINT ' + savepoint);
    } catch (rollbackError) {}
    transactionDepth = level;
    throw error;
  }
}

function flattenRecords(name, value) {
  const flattened = new Map();
  if (name === 'api-keys.json' && Array.isArray(value.keys)) {
    for (const item of value.keys) {
      if (item && item.id != null) flattened.set(JSON.stringify(['keys', String(item.id)]), item);
    }
    for (const [key, item] of Object.entries(value)) if (key !== 'keys') flattened.set(JSON.stringify([key]), item);
    return flattened;
  }
  for (const [key, item] of Object.entries(value)) {
    if (name === 'usage.json' && (key === '_reservations' || key === '_balances') && item && typeof item === 'object' && !Array.isArray(item)) {
      for (const [subKey, subValue] of Object.entries(item)) flattened.set(JSON.stringify([key, subKey]), subValue);
    } else flattened.set(JSON.stringify([key]), item);
  }
  return flattened;
}

function migrateDocument(name) {
  const markerName = 'document-records-v1:' + name;
  if (db.prepare('SELECT value FROM metadata WHERE name = ?').get(markerName)) return;
  const legacy = getStatement.get(name);
  transaction(() => {
    if (legacy) {
      let parsed;
      try { parsed = JSON.parse(legacy.value); } catch (error) { parsed = {}; }
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const insert = db.prepare('INSERT OR IGNORE INTO document_records(document, record_key, value) VALUES(?, ?, ?)');
        for (const [recordKey, item] of flattenRecords(name, parsed)) insert.run(name, recordKey, JSON.stringify(item));
      }
      deleteStatement.run(name);
    }
    db.prepare('INSERT INTO metadata(name, value) VALUES(?, ?)').run(markerName, new Date().toISOString());
  });
}

function readRecords(name, fallback) {
  migrateDocument(name);
  const value = {};
  const rows = db.prepare('SELECT record_key, value FROM document_records WHERE document = ? ORDER BY record_key').all(name);
  for (const row of rows) {
    let pathParts;
    try { pathParts = JSON.parse(row.record_key); } catch (error) { continue; }
    let item;
    try { item = JSON.parse(row.value); } catch (error) { continue; }
    if (name === 'api-keys.json' && pathParts.length === 2 && pathParts[0] === 'keys') {
      if (!Array.isArray(value.keys)) value.keys = [];
      value.keys.push(item);
    } else if (pathParts.length === 2) {
      if (!value[pathParts[0]] || typeof value[pathParts[0]] !== 'object') value[pathParts[0]] = {};
      value[pathParts[0]][pathParts[1]] = item;
    } else if (pathParts.length === 1) value[pathParts[0]] = item;
  }
  return rows.length ? value : (fallback === undefined ? {} : fallback);
}

function writeRecords(name, value) {
  migrateDocument(name);
  const desired = flattenRecords(name, value);
  transaction(() => {
    const currentRows = db.prepare('SELECT record_key, value FROM document_records WHERE document = ?').all(name);
    const current = new Map(currentRows.map(row => [row.record_key, row.value]));
    const removeRecord = db.prepare('DELETE FROM document_records WHERE document = ? AND record_key = ?');
    const upsert = db.prepare(`INSERT INTO document_records(document, record_key, value) VALUES(?, ?, ?)
      ON CONFLICT(document, record_key) DO UPDATE SET value = excluded.value`);
    for (const key of current.keys()) if (!desired.has(key)) removeRecord.run(name, key);
    for (const [key, item] of desired) {
      const serialized = JSON.stringify(item);
      if (current.get(key) !== serialized) upsert.run(name, key, serialized);
    }
  });
}

function read(name, fallback) {
  if (RECORD_DOCUMENTS.has(name)) return readRecords(name, fallback);
  const defaultValue = fallback === undefined ? {} : fallback;
  const row = getStatement.get(name);
  if (row) {
    try { return JSON.parse(row.value); } catch (error) { return defaultValue; }
  }
  if (APP_FILES.has(name)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file(name), 'utf8'));
      return parsed && typeof parsed === 'object' ? parsed : defaultValue;
    } catch (error) { return defaultValue; }
  }
  return defaultValue;
}

function write(name, value) {
  if (RECORD_DOCUMENTS.has(name) && value && typeof value === 'object' && !Array.isArray(value)) {
    writeRecords(name, value);
    return;
  }
  const serialized = JSON.stringify(value);
  if (serialized === undefined) throw new TypeError('SQLite store values must be JSON serializable');
  const current = getStatement.get(name);
  if (current && current.value === serialized) return;
  setStatement.run(name, serialized);
}

function migrateAuditEvents() {
  const marker = db.prepare('SELECT value FROM metadata WHERE name = ?').get('audit-events-table-v1');
  if (marker) return;
  const legacy = read('audit-events.json', []);
  transaction(() => {
    if (Array.isArray(legacy)) {
      const insert = db.prepare(`INSERT INTO audit_events(timestamp, action, address, key_id, plan, enabled)
        VALUES(?, ?, ?, ?, ?, ?)`);
      for (const item of legacy.slice(-2000)) {
        if (!item || typeof item !== 'object') continue;
        insert.run(String(item.timestamp || new Date(0).toISOString()), String(item.action || 'legacy'),
          String(item.address || ''), item.keyId == null ? null : String(item.keyId),
          item.plan == null ? null : String(item.plan), typeof item.enabled === 'boolean' ? Number(item.enabled) : null);
      }
    }
    deleteStatement.run('audit-events.json');
    db.prepare('INSERT INTO metadata(name, value) VALUES(?, ?)').run('audit-events-table-v1', new Date().toISOString());
  });
}

function appendAuditEvent(event) {
  migrateAuditEvents();
  transaction(() => {
    db.prepare(`INSERT INTO audit_events(timestamp, action, address, key_id, plan, enabled)
      VALUES(?, ?, ?, ?, ?, ?)`).run(
      String(event.timestamp || new Date().toISOString()), String(event.action || ''), String(event.address || ''),
      event.keyId == null ? null : String(event.keyId), event.plan == null ? null : String(event.plan),
      typeof event.enabled === 'boolean' ? Number(event.enabled) : null);
    db.exec('DELETE FROM audit_events WHERE id NOT IN (SELECT id FROM audit_events ORDER BY id DESC LIMIT 2000)');
  });
}

function readAuditEvents(limit = 2000) {
  migrateAuditEvents();
  const count = Math.max(0, Math.min(2000, Number(limit) || 0));
  return db.prepare(`SELECT timestamp, action, address, key_id AS keyId, plan, enabled
    FROM audit_events ORDER BY id DESC LIMIT ?`).all(count).map(row => ({
      ...row,
      enabled: row.enabled == null ? null : Boolean(row.enabled)
    }));
}

function remove(name) {
  deleteStatement.run(name);
}

function backup(destination) {
  const target = path.resolve(destination || path.join(ROOT, 'backups', 'nouslink-' + new Date().toISOString().replace(/[:.]/g, '-') + '.sqlite'));
  if (!target.startsWith(ROOT + path.sep)) throw new Error('Backup destination must be inside the data directory');
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  db.exec('PRAGMA wal_checkpoint(FULL)');
  const temporary = target + '.tmp';
  fs.copyFileSync(DB_FILE, temporary);
  if (!verifyBackup(temporary)) {
    fs.rmSync(temporary, { force: true });
    throw new Error('SQLite integrity check failed for the backup');
  }
  fs.renameSync(temporary, target);
  const recent = fs.readdirSync(path.dirname(target))
    .filter(name => /^nouslink-.*\.sqlite$/.test(name))
    .map(name => ({ path: path.join(path.dirname(target), name), time: fs.statSync(path.join(path.dirname(target), name)).mtimeMs }))
    .sort((a, b) => b.time - a.time);
  for (const stale of recent.slice(10)) fs.rmSync(stale.path, { force: true });
  return target;
}

function verifyBackup(filename) {
  let snapshot;
  try {
    snapshot = new DatabaseSync(path.resolve(filename), { readOnly: true });
    const result = snapshot.prepare('PRAGMA integrity_check').all();
    return result.length === 1 && result[0].integrity_check === 'ok';
  } catch (error) {
    return false;
  } finally {
    if (snapshot) snapshot.close();
  }
}

importLegacyJson();

module.exports = { ROOT, APP_ROOT, DB_FILE, file, read, write, remove, transaction, backup, verifyBackup,
  appendAuditEvent, readAuditEvents, close: () => db.close() };

