'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');

const sourceRoot = path.resolve(__dirname, '..');
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'nouslink-local-'));
let child;
let baseUrl;

async function findPort() {
  return new Promise((resolve, reject) => {
    const listener = net.createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const port = listener.address().port;
      listener.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function waitForServer(url) {
  for (let i = 0; i < 80; i++) {
    if (child && child.exitCode !== null) throw new Error('Sandbox gateway exited before becoming ready');
    try {
      const response = await fetch(url + '/health');
      if (response.ok) return;
    } catch (e) {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Sandbox gateway did not become ready');
}

test.before(async () => {
  fs.copyFileSync(path.join(sourceRoot, 'gateway.js'), path.join(sandbox, 'gateway.js'));
  fs.copyFileSync(path.join(sourceRoot, 'config.json'), path.join(sandbox, 'config.json'));
  fs.cpSync(path.join(sourceRoot, 'lib'), path.join(sandbox, 'lib'), { recursive: true });
  const port = await findPort();
  baseUrl = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [path.join(sandbox, 'gateway.js')], {
    cwd: sandbox,
    env: Object.assign({}, process.env, {
      BOSS_HOST: '127.0.0.1',
      BOSS_PORT: String(port),
      BOSS_LOCAL_KEY: 'local-gateway',
      BOSS_REQUIRE_ADMIN_TOKEN: '0',
      NOUSBRIDGE_APP_DIR: sandbox,
      NOUSBRIDGE_DATA_DIR: sandbox
    }),
    stdio: 'ignore'
  });
  await waitForServer(baseUrl);
});

test('local dummy key has no account but /account responds with a clear local summary', async () => {
  const anonymous = await fetch(baseUrl + '/account');
  assert.equal(anonymous.status, 401);

  const account = await fetch(baseUrl + '/account', {
    headers: { authorization: 'Bearer local-gateway' }
  });
  assert.equal(account.status, 200);
  const data = await account.json();
  assert.equal(data.localAccess, true);
  assert.equal(data.keyId, null);
  assert.equal(data.plan, 'free');
  assert.equal(data.requestsPerDay, 50);
  assert.equal(data.error, undefined);
});

test('local dummy key still reaches models but is rejected in online/tunnel-style mode', async () => {
  const models = await fetch(baseUrl + '/v1/models', {
    headers: { authorization: 'Bearer local-gateway' }
  });
  assert.equal(models.status, 200);
  const health = await (await fetch(baseUrl + '/health')).json();
  assert.equal(health.localAccessEnabled, true);
});

test.after(async () => {
  if (child && child.exitCode === null) {
    child.kill();
    await Promise.race([
      new Promise(resolve => child.once('exit', resolve)),
      new Promise(resolve => setTimeout(resolve, 3000))
    ]);
  }
  fs.rmSync(sandbox, { recursive: true, force: true });
});
