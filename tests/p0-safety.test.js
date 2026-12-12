'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nouslink-p0-'));
process.env.NOUSBRIDGE_DATA_DIR = dataDir;
process.env.NOUSBRIDGE_APP_DIR = dataDir;
const billing = require('../lib/billing');
const rateLimit = require('../lib/rate-limit');

test('usage reservation releases on failure and commits exactly once', () => {
  billing.ensureAccount('test-key', 'free');

  const failed = billing.reserveUsage('test-key');
  assert.equal(failed.allowed, true);
  assert.equal(billing.checkQuota('test-key').used, 1);
  assert.equal(billing.releaseUsage(failed.reservationId), true);
  assert.equal(billing.releaseUsage(failed.reservationId), true);
  assert.equal(billing.checkQuota('test-key').used, 0);
  assert.equal(billing.commitUsage(failed.reservationId), false);

  const successful = billing.reserveUsage('test-key');
  assert.equal(billing.commitUsage(successful.reservationId), true);
  assert.equal(billing.commitUsage(successful.reservationId), true);
  assert.equal(billing.checkQuota('test-key').used, 1);
});

test('pending reservations count toward quota and prevent parallel oversubscription', () => {
  billing.ensureAccount('quota-key', 'free');
  const reservations = [];
  for (let i = 0; i < 50; i++) {
    const result = billing.reserveUsage('quota-key');
    assert.equal(result.allowed, true, `reservation ${i + 1} should fit`);
    reservations.push(result.reservationId);
  }
  const overflow = billing.reserveUsage('quota-key');
  assert.equal(overflow.allowed, false);
  assert.equal(overflow.reason, 'quota_exceeded');
  assert.equal(overflow.used, 50);

  assert.equal(billing.releaseUsage(reservations[0]), true);
  assert.equal(billing.reserveUsage('quota-key').allowed, true);
});

test('unused requests roll over and a new daily grant is added to the balance', () => {
  billing.ensureAccount('rollover-key', 'free');
  assert.equal(billing.accountInfo('rollover-key').remainingRequests, 50);
  for (let i = 0; i < 5; i++) {
    const request = billing.reserveUsage('rollover-key');
    assert.equal(request.allowed, true);
    assert.equal(billing.commitUsage(request.reservationId), true);
  }
  assert.equal(billing.accountInfo('rollover-key').remainingRequests, 45);
  const usage = billing.store.read('usage.json', {});
  usage._balances['rollover-key'].nextRenewalAt = Date.now() - 1;
  billing.store.write('usage.json', usage);
  const afterRenewal = billing.accountInfo('rollover-key');
  assert.equal(afterRenewal.remainingRequests, 95);
  assert.ok(Date.parse(afterRenewal.nextRenewalAt) > Date.now());
});

test('payment activation validates amount and is idempotent', () => {
  billing.ensureAccount('payment-key', 'free');
  billing.store.write('payments.json', {
    pay_ok: { keyId: 'payment-key', plan: 'pro', provider: 'yookassa', amount: 299, currency: 'RUB', status: 'pending' },
    pay_bad: { keyId: 'payment-key-2', plan: 'pro', provider: 'yookassa', amount: 299, currency: 'RUB', status: 'pending' }
  });

  const activated = billing.activatePayment({
    paymentId: 'pay_ok', provider: 'yookassa', keyId: 'payment-key', plan: 'pro', amount: '299.00', currency: 'RUB'
  });
  assert.equal(activated.ok, true);
  const expiry = activated.account.validUntil;
  assert.equal(billing.getPayment('pay_ok').status, 'succeeded');

  const duplicate = billing.activatePayment({
    paymentId: 'pay_ok', provider: 'yookassa', keyId: 'payment-key', plan: 'pro', amount: '299.00', currency: 'RUB'
  });
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.duplicate, true);
  assert.equal(billing.accountInfo('payment-key').validUntil, expiry);

  const rejected = billing.activatePayment({
    paymentId: 'pay_bad', provider: 'yookassa', keyId: 'payment-key-2', plan: 'pro', amount: '1.00', currency: 'RUB'
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, 'payment_amount_mismatch');
  assert.equal(billing.getPayment('pay_bad').status, 'pending');
  assert.equal(billing.accountInfo('payment-key-2').plan, 'free');
});

test('registration limit is persisted per client address', () => {
  const config = { registration: { enabled: true, maxPerIpPerHour: 2 } };
  const req = ip => ({ socket: { remoteAddress: ip }, headers: {} });
  assert.equal(rateLimit.takeRegistrationSlot(req('203.0.113.10'), config).allowed, true);
  assert.equal(rateLimit.takeRegistrationSlot(req('203.0.113.10'), config).allowed, true);
  const blocked = rateLimit.takeRegistrationSlot(req('203.0.113.10'), config);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, 'registration_rate_limited');
  assert.equal(rateLimit.takeRegistrationSlot(req('203.0.113.11'), config).allowed, true);
});

test('Cloudflare visitor IP is trusted only after explicit launch opt-in', () => {
  const prior = process.env.BOSS_TRUST_CLOUDFLARE_IP;
  const config = { registration: { enabled: true, maxPerIpPerHour: 1, trustCloudflareIpHeader: true } };
  const req = ip => ({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'cf-connecting-ip': ip } });
  try {
    delete process.env.BOSS_TRUST_CLOUDFLARE_IP;
    assert.equal(rateLimit.takeRegistrationSlot(req('198.51.100.40'), config).allowed, true);
    assert.equal(rateLimit.takeRegistrationSlot(req('198.51.100.41'), config).allowed, false,
      'without opt-in both requests must use the loopback address');
    process.env.BOSS_TRUST_CLOUDFLARE_IP = '1';
    assert.equal(rateLimit.takeRegistrationSlot(req('198.51.100.42'), config).allowed, true);
    assert.equal(rateLimit.takeRegistrationSlot(req('198.51.100.43'), config).allowed, true,
      'with opt-in each valid visitor IP gets its own bucket');
  } finally {
    if (prior === undefined) delete process.env.BOSS_TRUST_CLOUDFLARE_IP;
    else process.env.BOSS_TRUST_CLOUDFLARE_IP = prior;
  }
});

test('unlimited plans report no numeric balance and remain allowed', () => {
  const plans = billing.getPlans();
  const prior = plans.unlimited;
  plans.unlimited = { name: 'Unlimited', requestsPerDay: 0, price: { rub: 0, usd: 0 } };
  try {
    billing.ensureAccount('unlimited-key', 'unlimited');
    const account = billing.accountInfo('unlimited-key');
    assert.equal(account.remainingRequests, null);
    assert.equal(billing.checkQuota('unlimited-key').allowed, true);
    const reservation = billing.reserveUsage('unlimited-key');
    assert.equal(reservation.allowed, true);
    assert.equal(reservation.remaining, null);
    assert.equal(billing.commitUsage(reservation.reservationId), true);
  } finally {
    if (prior === undefined) delete plans.unlimited;
    else plans.unlimited = prior;
  }
});

test('SQLite record documents round-trip keys, nested quota state, and payments', () => {
  const { store } = billing;
  store.write('api-keys.json', { keys: [{ id: 'key_a', hash: 'hash-a' }, { id: 'key_b', hash: 'hash-b' }] });
  assert.deepEqual(new Set(store.read('api-keys.json', { keys: [] }).keys.map(key => key.id)), new Set(['key_a', 'key_b']));
  store.write('usage.json', {
    key_a: { date: '2026-12-11', count: 2 },
    _balances: { key_a: { remaining: 48, nextRenewalAt: 1797033600000 } },
    _reservations: { use_a: { keyId: 'key_a', status: 'reserved' } }
  });
  assert.deepEqual(store.read('usage.json'), {
    key_a: { date: '2026-12-11', count: 2 },
    _balances: { key_a: { remaining: 48, nextRenewalAt: 1797033600000 } },
    _reservations: { use_a: { keyId: 'key_a', status: 'reserved' } }
  });
  store.write('payments.json', { payment_a: { keyId: 'key_a', status: 'pending' } });
  assert.deepEqual(store.read('payments.json'), { payment_a: { keyId: 'key_a', status: 'pending' } });
});

test('registration can be closed and unimplemented email verification fails closed', () => {
  const req = { socket: { remoteAddress: '127.0.0.1' }, headers: {} };
  assert.equal(rateLimit.takeRegistrationSlot(req, { registration: { enabled: false } }).reason, 'registration_disabled');
  assert.equal(rateLimit.takeRegistrationSlot(req, { registration: { emailVerification: true } }).reason, 'email_verification_unavailable');
});

test('SQLite transactions roll back as a unit and create restorable snapshots', () => {
  const { store } = billing;
  store.write('transaction-a.json', { value: 1 });
  assert.throws(() => store.transaction(() => {
    store.write('transaction-a.json', { value: 2 });
    store.write('transaction-b.json', { value: 3 });
    throw new Error('rollback');
  }), /rollback/);
  assert.deepEqual(store.read('transaction-a.json'), { value: 1 });
  assert.deepEqual(store.read('transaction-b.json', null), null);
  const snapshot = store.backup();
  assert.equal(fs.existsSync(snapshot), true);
  assert.equal(store.verifyBackup(snapshot), true);
});

test('legacy JSON state is imported with a private backup and original data preserved', () => {
  const legacyApp = fs.mkdtempSync(path.join(dataDir, 'legacy-app-'));
  const migratedData = path.join(dataDir, 'migrated-data');
  fs.writeFileSync(path.join(legacyApp, 'accounts.json'), JSON.stringify({ legacy: { plan: 'pro' } }));
  fs.writeFileSync(path.join(legacyApp, 'nous-session.json'), JSON.stringify({ accessToken: 'test-only-token' }));
  const storePath = path.join(__dirname, '..', 'lib', 'store.js');
  const script = "const s=require(process.argv[1]);const a=s.read('accounts.json',{});if(a.legacy.plan!=='pro')process.exit(2);if(require('node:fs').readFileSync(s.file('nous-session.json'),'utf8').indexOf('test-only-token')<0)process.exit(3);s.close()";
  const child = spawnSync(process.execPath, ['-e', script, storePath], {
    encoding: 'utf8',
    env: Object.assign({}, process.env, { NOUSBRIDGE_APP_DIR: legacyApp, NOUSBRIDGE_DATA_DIR: migratedData })
  });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  assert.equal(JSON.parse(fs.readFileSync(path.join(legacyApp, 'accounts.json'), 'utf8')).legacy.plan, 'pro');
  assert.equal(fs.existsSync(path.join(migratedData, 'backups')), true);
  fs.rmSync(legacyApp, { recursive: true, force: true });
});

test.after(() => {
  billing.store.backup();
  billing.store.close();
  delete process.env.NOUSBRIDGE_DATA_DIR;
  delete process.env.NOUSBRIDGE_APP_DIR;
  fs.rmSync(dataDir, { recursive: true, force: true });
});
