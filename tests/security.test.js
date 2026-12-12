'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSecurity } = require('../lib/security');

function makeSecurity(allowLocalAccess) {
  return createSecurity({
    localKey: 'local-gateway',
    allowLocalAccess,
    billing: { CONFIG: {} },
    rateLimit: { clientAddress: () => '127.0.0.1', takeMemoryLimit: () => ({ allowed: true }) },
    findApiKey: async () => null,
    log: () => {},
    json: () => {}
  });
}

const localRequest = headers => ({
  socket: { remoteAddress: '127.0.0.1' },
  headers: headers || {}
});

test('local-only access is disabled for tunnel and public launch modes', () => {
  const secureMode = makeSecurity(false);
  assert.equal(secureMode.isLocalDirect(localRequest()), false);
  assert.equal(secureMode.isLocalDirect(localRequest({ 'cf-connecting-ip': '198.51.100.10' })), false);
});

test('dummy local access is available only to direct loopback requests without proxy headers', async () => {
  const localMode = makeSecurity(true);
  assert.equal(localMode.isLocalDirect(localRequest()), true);
  const authenticatedLocally = localRequest();
  authenticatedLocally.headers.authorization = 'Bearer local-gateway';
  assert.equal(await localMode.requireAuth(authenticatedLocally, {}), true);
  assert.equal(authenticatedLocally.apiKey, null);
  assert.equal(localMode.isLocalDirect(localRequest({ 'x-forwarded-for': '198.51.100.10' })), false);
  assert.equal(localMode.isLocalDirect(localRequest({ 'x-real-ip': '198.51.100.10' })), false);
  assert.equal(localMode.isLocalDirect(localRequest({ 'cf-connecting-ip': '198.51.100.10' })), false);
  assert.equal(localMode.isLocalDirect({ socket: { remoteAddress: '203.0.113.10' }, headers: {} }), false);
});
