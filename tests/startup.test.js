'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('gateway refuses public exposure without a strong admin token', () => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'nouslink-startup-'));
  try {
    for (const options of [
      { BOSS_HOST: '0.0.0.0' },
      { BOSS_HOST: '127.0.0.1', BOSS_REQUIRE_ADMIN_TOKEN: '1' }
    ]) {
      const result = spawnSync(process.execPath, [path.join(__dirname, '..', 'gateway.js')], {
        encoding: 'utf8',
        timeout: 10000,
        env: Object.assign({}, process.env, options, {
          BOSS_PORT: '8787',
          BOSS_ADMIN_TOKEN: 'short',
          NOUSBRIDGE_APP_DIR: sandbox,
          NOUSBRIDGE_DATA_DIR: path.join(sandbox, options.BOSS_HOST.replace(/[^a-z0-9]/gi, '_'))
        })
      });
      assert.equal(result.status, 1, result.stderr || result.stdout);
      assert.match(result.stdout, /refusing public exposure/);
    }
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});
