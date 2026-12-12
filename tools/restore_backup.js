'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const store = require('../lib/store');

const source = path.resolve(process.argv[2] || '');
if (!process.argv[2] || !fs.existsSync(source) || source.toLowerCase() === store.DB_FILE.toLowerCase()) {
  console.error('Usage: npm run restore -- <path-to-verified-sqlite-backup>');
  store.close();
  process.exit(2);
}

let candidate;
try {
  candidate = new DatabaseSync(source, { readOnly: true });
  const integrity = candidate.prepare('PRAGMA integrity_check').all();
  candidate.prepare('SELECT name, value FROM kv LIMIT 1').all();
  candidate.close();
  candidate = null;
  if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') throw new Error('Backup failed SQLite integrity_check');

  const currentBackup = store.backup();
  store.close();
  const temporary = store.DB_FILE + '.restore.tmp';
  fs.copyFileSync(source, temporary);
  fs.renameSync(temporary, store.DB_FILE);
  console.log('Database restored. Previous state saved at: ' + currentBackup);
} catch (error) {
  if (candidate) candidate.close();
  try { store.close(); } catch (closeError) {}
  console.error('Restore failed: ' + error.message);
  process.exitCode = 1;
}
