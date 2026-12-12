'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('verified SQLite snapshots can restore the previous application state', () => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'nouslink-restore-'));
  const dataDir = path.join(sandbox, 'data');
  const backup = path.join(dataDir, 'backups', 'restore-fixture.sqlite');
  const env = Object.assign({}, process.env, { NOUSBRIDGE_APP_DIR: sandbox, NOUSBRIDGE_DATA_DIR: dataDir });
  const storePath = path.join(__dirname, '..', 'lib', 'store.js');
  try {
    const setup = spawnSync(process.execPath, ['-e', "const s=require(process.argv[1]);s.write('payments.json',{version:1});s.backup(process.env.SNAPSHOT);s.write('payments.json',{version:2});s.close()", storePath], {
      encoding: 'utf8', env: Object.assign({}, env, { SNAPSHOT: backup })
    });
    assert.equal(setup.status, 0, setup.stderr || setup.stdout);

    const restore = spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'restore_backup.js'), backup], { encoding: 'utf8', env });
    assert.equal(restore.status, 0, restore.stderr || restore.stdout);

    const verify = spawnSync(process.execPath, ['-e', "const s=require(process.argv[1]);const p=s.read('payments.json',{});s.close();if(p.version!==1)process.exit(2)", storePath], { encoding: 'utf8', env });
    assert.equal(verify.status, 0, verify.stderr || verify.stdout);
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});
