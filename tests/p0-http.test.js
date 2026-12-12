'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { spawn } = require('node:child_process');

const sourceRoot = path.resolve(__dirname, '..');
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'nouslink-http-'));
let child;
let authServer;
let authUrl;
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
  authServer = http.createServer((req, res) => {
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const match = /^test-user-token-(.+)$/.exec(token);
    res.setHeader('content-type', 'application/json');
    if (req.url !== '/auth/v1/user' || req.headers.apikey !== 'test-anon-key' || !match) {
      res.writeHead(401); res.end(JSON.stringify({ message: 'invalid token' })); return;
    }
    res.end(JSON.stringify({ id: 'auth-user-' + match[1], email: match[1] + '@example.test' }));
  });
  await new Promise(resolve => authServer.listen(0, '127.0.0.1', resolve));
  authUrl = `http://127.0.0.1:${authServer.address().port}`;
  fs.copyFileSync(path.join(sourceRoot, 'gateway.js'), path.join(sandbox, 'gateway.js'));
  fs.copyFileSync(path.join(sourceRoot, 'config.json'), path.join(sandbox, 'config.json'));
  fs.cpSync(path.join(sourceRoot, 'lib'), path.join(sandbox, 'lib'), { recursive: true });
  const config = JSON.parse(fs.readFileSync(path.join(sandbox, 'config.json'), 'utf8'));
  config.registration.maxPerIpPerHour = 1;
  // Exercise paid-plan admin controls in this isolated fixture; production config remains disabled.
  config.billing.enabled = true;
  config.plans.pro = { name: 'Test Pro', requestsPerDay: 2000, price: { rub: 299, usd: 5 } };
  fs.writeFileSync(path.join(sandbox, 'config.json'), JSON.stringify(config, null, 2));

  const port = await findPort();
  baseUrl = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [path.join(sandbox, 'gateway.js')], {
    cwd: sandbox,
    env: Object.assign({}, process.env, {
      BOSS_HOST: '127.0.0.1',
      BOSS_PORT: String(port),
      BOSS_ADMIN_TOKEN: 'test-admin-token-with-at-least-32-characters',
      BOSS_REQUIRE_ADMIN_TOKEN: '1',
      BOSS_TRUST_CLOUDFLARE_IP: '1',
      SUPABASE_URL: authUrl,
      SUPABASE_ANON_KEY: 'test-anon-key',
      NOUSBRIDGE_APP_DIR: sandbox,
      NOUSBRIDGE_DATA_DIR: sandbox
    }),
    stdio: 'ignore'
  });
  await waitForServer(baseUrl);
});

test('HTTP registration limits, async key auth, CORS, and failed-request refund', async () => {
  const registered = await fetch(baseUrl + '/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-user-token-sandbox' },
    body: JSON.stringify({ name: 'sandbox-test' })
  });
  assert.equal(registered.status, 200);
  const credentials = await registered.json();
  assert.match(credentials.apiKey, /^nb_key_[a-f0-9]{12}_/);

  const repeatedRegistration = await fetch(baseUrl + '/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-user-token-sandbox' },
    body: '{}'
  });
  assert.equal(repeatedRegistration.status, 200);
  assert.equal((await repeatedRegistration.json()).alreadyRegistered, true);
  const secondAccountAtSameIp = await fetch(baseUrl + '/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-user-token-second' },
    body: '{}'
  });
  assert.equal(secondAccountAtSameIp.status, 429);

  const cabinetBeforeRotation = await fetch(baseUrl + '/cabinet/data', {
    headers: { authorization: 'Bearer test-user-token-sandbox' }
  });
  assert.equal(cabinetBeforeRotation.status, 200);
  const cabinetData = await cabinetBeforeRotation.json();
  assert.equal(cabinetData.remainingRequests, 50);
  assert.equal(cabinetData.hasApiKey, true);
  assert.ok(cabinetData.nextRenewalAt);

  const models = await fetch(baseUrl + '/v1/models', {
    headers: { authorization: `Bearer ${credentials.apiKey}` }
  });
  assert.equal(models.status, 200);

  const disabled = await fetch(baseUrl + '/admin/registration', {
    method: 'POST',
    headers: { authorization: 'Bearer test-admin-token-with-at-least-32-characters', 'content-type': 'application/json' },
    body: JSON.stringify({ enabled: false })
  });
  assert.equal(disabled.status, 200);
  const blockedRegistration = await fetch(baseUrl + '/register', {
    method: 'POST', headers: { authorization: 'Bearer test-user-token-blocked', 'content-type': 'application/json' }, body: '{}'
  });
  assert.equal(blockedRegistration.status, 403);
  const planUpdated = await fetch(baseUrl + '/admin/key/update', {
    method: 'POST',
    headers: { authorization: 'Bearer test-admin-token-with-at-least-32-characters', 'content-type': 'application/json' },
    body: JSON.stringify({ keyId: credentials.keyId, plan: 'pro' })
  });
  assert.equal(planUpdated.status, 200);

  const rotated = await fetch(baseUrl + '/admin/key/rotate', {
    method: 'POST',
    headers: { authorization: 'Bearer test-admin-token-with-at-least-32-characters', 'content-type': 'application/json' },
    body: JSON.stringify({ keyId: credentials.keyId })
  });
  assert.equal(rotated.status, 200);
  const replacement = await rotated.json();
  assert.match(replacement.apiKey, /^nb_key_[a-f0-9]{12}_/);
  const transferredAccount = await fetch(baseUrl + '/account', { headers: { authorization: `Bearer ${replacement.apiKey}` } });
  assert.equal((await transferredAccount.json()).plan, 'pro');
  assert.equal((await fetch(baseUrl + '/v1/models', { headers: { authorization: `Bearer ${credentials.apiKey}` } })).status, 401);
  assert.equal((await fetch(baseUrl + '/v1/models', { headers: { authorization: `Bearer ${replacement.apiKey}` } })).status, 200);
  assert.equal((await (await fetch(baseUrl + '/admin/audit', { headers: { authorization: 'Bearer test-admin-token-with-at-least-32-characters' } })).json()).events[0].action, 'key.rotated');

  assert.equal((await fetch(baseUrl + '/admin/registration', {
    method: 'POST',
    headers: { authorization: 'Bearer test-admin-token-with-at-least-32-characters', 'content-type': 'application/json' },
    body: JSON.stringify({ enabled: true })
  })).status, 200);
  const parallelRegistrations = await Promise.all(Array.from({ length: 8 }, (_, index) => fetch(baseUrl + '/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer test-user-token-parallel-${index}`, 'cf-connecting-ip': '198.51.100.' + (index + 1) },
    body: JSON.stringify({ name: 'parallel-' + index })
  })));
  assert.equal(parallelRegistrations.filter(response => response.status === 200).length, 8);

  const rejectedOrigin = await fetch(baseUrl + '/health', {
    headers: { origin: 'https://untrusted.example' }
  });
  assert.equal(rejectedOrigin.status, 403);
  const rebindingOrigin = await fetch(baseUrl + '/connect-data', {
    headers: { origin: 'http://attacker.example:' + new URL(baseUrl).port, host: 'attacker.example:' + new URL(baseUrl).port }
  });
  assert.equal(rebindingOrigin.status, 403);

  const protectedConnect = await fetch(baseUrl + '/connect-data', { headers: { 'x-real-ip': '203.0.113.1' } });
  assert.equal(protectedConnect.status, 403);
  const disabledLocalConnect = await fetch(baseUrl + '/connect-data');
  assert.equal(disabledLocalConnect.status, 403);
  const localDummyKey = await fetch(baseUrl + '/v1/models', {
    headers: { authorization: 'Bearer local-gateway' }
  });
  assert.equal(localDummyKey.status, 401);
  const health = await (await fetch(baseUrl + '/health')).json();
  assert.equal(Object.prototype.hasOwnProperty.call(health, 'hasAccess'), false);
  assert.equal(health.localAccessEnabled, false);
  assert.equal((await fetch(baseUrl + '/ready')).status, 503);

  const oversized = await fetch(baseUrl + '/v1/chat/completions', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${replacement.apiKey}`,
      'content-type': 'application/json'
    },
    body: 'x'.repeat(1024 * 1024 + 64)
  });
  assert.equal(oversized.status, 413);

  const malformedWebhook = await fetch(baseUrl + '/webhooks/stripe', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: 'x'.repeat(1024 * 1024 + 64),
    signal: AbortSignal.timeout(5000)
  });
  assert.equal(malformedWebhook.status, 413);
  assert.equal((await fetch(baseUrl + '/health')).status, 200);

  const account = await fetch(baseUrl + '/account', {
    headers: { authorization: `Bearer ${replacement.apiKey}` }
  });
  assert.equal(account.status, 200);
  assert.equal((await account.json()).usedToday, 0);
});

test.after(async () => {
  if (child && child.exitCode === null) {
    child.kill();
    await Promise.race([
      new Promise(resolve => child.once('exit', resolve)),
      new Promise(resolve => setTimeout(resolve, 3000))
    ]);
  }
  if (authServer) await new Promise(resolve => authServer.close(resolve));
  fs.rmSync(sandbox, { recursive: true, force: true });
});

