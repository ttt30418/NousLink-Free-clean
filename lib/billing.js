'use strict';

/* Планы, квоты, платежи ЮKassa / Stripe, активация подписок по webhook. */

const crypto = require('crypto');
const store = require('./store');

const CONFIG = store.read('config.json', {});
const PLANS = CONFIG.plans || {
  free: { name: 'Free', requestsPerDay: 50, price: { rub: 0, usd: 0 } },
  pro: { name: 'Pro', requestsPerDay: 2000, price: { rub: 299, usd: 5 } },
  unlimited: { name: 'Unlimited', requestsPerDay: 0, price: { rub: 999, usd: 19 } }
};
const SUB_DAYS = Number(CONFIG.subscriptionDays || 30);

const today = () => new Date().toISOString().slice(0, 10);

function getPlans() {
  return PLANS;
}

function planInfo(id) {
  const p = Object.prototype.hasOwnProperty.call(PLANS, id) ? PLANS[id] : null;
  return p ? Object.assign({ id }, p) : null;
}

function readAccounts() {
  return store.read('accounts.json', {});
}

function account(keyId) {
  return readAccounts()[keyId] || null;
}

function saveAccount(keyId, acc) {
  const all = readAccounts();
  all[keyId] = acc;
  store.write('accounts.json', all);
}

function ensureAccount(keyId, planId) {
  const existing = account(keyId);
  if (existing) return existing;
  const acc = {
    keyId,
    plan: planId || 'free',
    email: '',
    active: true,
    validUntil: null,
    createdAt: new Date().toISOString()
  };
  saveAccount(keyId, acc);
  return acc;
}

function effectivePlan(keyId) {
  const acc = account(keyId);
  if (!acc) return null;
  if (acc.validUntil && Date.parse(acc.validUntil) < Date.now() && acc.plan !== 'free') {
    acc.plan = 'free';
    acc.validUntil = null;
    saveAccount(keyId, acc);
  }
  return planInfo(acc.plan) || planInfo('free');
}

function readUsage() {
  return store.read('usage.json', {});
}

const RESERVATION_TTL_MS = 30 * 60 * 1000;
const RESERVATION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function readUsageState() {
  const state = readUsage();
  if (!state._reservations || typeof state._reservations !== 'object') state._reservations = {};
  return state;
}

function pruneReservations(state, now) {
  const reservations = state._reservations;
  for (const id of Object.keys(reservations)) {
    const r = reservations[id];
    if (!r || (r.status !== 'reserved' && now - Date.parse(r.updatedAt || r.createdAt || 0) > RESERVATION_RETENTION_MS)) {
      delete reservations[id];
    } else if (r.status === 'reserved' && Date.parse(r.expiresAt) <= now) {
      r.status = 'expired';
      r.updatedAt = new Date(now).toISOString();
    }
  }
}

function reservedToday(state, keyId, now) {
  return Object.values(state._reservations).filter(r =>
    r && r.status === 'reserved' && r.keyId === keyId && r.date === today() && Date.parse(r.expiresAt) > now
  ).length;
}

function reservedCredits(state, keyId, now) {
  return Object.values(state._reservations).filter(r =>
    r && r.status === 'reserved' && r.keyId === keyId && Date.parse(r.expiresAt) > now
  ).length;
}

function nextUtcMidnight(now) {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1);
}

function creditBalance(state, keyId, plan, now) {
  if (!state._balances || typeof state._balances !== 'object') state._balances = {};
  const grant = Math.max(0, Number(plan && plan.requestsPerDay) || 0);
  let balance = state._balances[keyId];
  if (!balance || !Number.isFinite(Number(balance.remaining)) || !Number.isFinite(Number(balance.nextRenewalAt))) {
    const daily = state[keyId];
    const alreadyUsedToday = daily && daily.date === today() ? Math.max(0, Number(daily.count) || 0) : 0;
    balance = {
      remaining: Math.max(0, grant - alreadyUsedToday),
      nextRenewalAt: nextUtcMidnight(now)
    };
    state._balances[keyId] = balance;
  }
  if (grant > 0 && balance.nextRenewalAt <= now) {
    const renewals = Math.floor((now - balance.nextRenewalAt) / DAY_MS) + 1;
    balance.remaining += renewals * grant;
    balance.nextRenewalAt += renewals * DAY_MS;
  }
  return balance;
}

function usedToday(keyId) {
  const state = readUsageState();
  const rec = state[keyId];
  const committed = rec && rec.date === today() ? (Number(rec.count) || 0) : 0;
  return committed + reservedToday(state, keyId, Date.now());
}

function reserveUsage(keyId) {
  return store.transaction(() => {
  const now = Date.now();
  const state = readUsageState();
  pruneReservations(state, now);
  const acc = account(keyId);
  if (acc && acc.active === false) {
    store.write('usage.json', state);
    return { allowed: false, reason: 'account_disabled', used: usedToday(keyId), limit: 0, plan: effectivePlan(keyId) };
  }
  const plan = effectivePlan(keyId);
  const balance = creditBalance(state, keyId, plan, now);
  const rec = state[keyId];
  const committed = rec && rec.date === today() ? (Number(rec.count) || 0) : 0;
  const pending = reservedCredits(state, keyId, now);
  const used = committed + reservedToday(state, keyId, now);
  const limit = plan ? Number(plan.requestsPerDay) || 0 : 0;
  if (limit > 0 && balance.remaining - pending <= 0) {
    store.write('usage.json', state);
    return { allowed: false, reason: 'quota_exceeded', used: Math.max(used, limit), limit, plan, remaining: 0, nextRenewalAt: new Date(balance.nextRenewalAt).toISOString() };
  }

  const reservationId = 'use_' + crypto.randomUUID();
  state._reservations[reservationId] = {
    keyId,
    date: today(),
    status: 'reserved',
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + RESERVATION_TTL_MS).toISOString()
  };
  store.write('usage.json', state);
  return { allowed: true, reservationId, used: used + 1, limit, plan,
    remaining: limit === 0 ? null : Math.max(0, balance.remaining - pending - 1),
    nextRenewalAt: new Date(balance.nextRenewalAt).toISOString() };
  });
}

function commitUsage(reservationId) {
  return store.transaction(() => {
  const state = readUsageState();
  const r = state._reservations[reservationId];
  if (!r) return false;
  if (r.status === 'committed') return true;
  const now = Date.now();
  if (r.status !== 'reserved' || Date.parse(r.expiresAt) <= now) {
    if (r.status === 'reserved') r.status = 'expired';
    r.updatedAt = new Date(now).toISOString();
    store.write('usage.json', state);
    return false;
  }

  const plan = effectivePlan(r.keyId);
  const balance = creditBalance(state, r.keyId, plan, now);
  if (Number(plan && plan.requestsPerDay) > 0) {
    if (balance.remaining <= 0) {
      r.status = 'expired';
      r.updatedAt = new Date(now).toISOString();
      store.write('usage.json', state);
      return false;
    }
    balance.remaining--;
  }

  const rec = state[r.keyId];
  if (!rec || rec.date !== r.date) state[r.keyId] = { date: r.date, count: 1 };
  else state[r.keyId].count = (Number(state[r.keyId].count) || 0) + 1;
  r.status = 'committed';
  r.updatedAt = new Date(now).toISOString();
  store.write('usage.json', state);
  return true;
  });
}

function releaseUsage(reservationId) {
  return store.transaction(() => {
  const state = readUsageState();
  const r = state._reservations[reservationId];
  if (!r) return false;
  if (r.status === 'released') return true;
  if (r.status !== 'reserved') return false;
  r.status = 'released';
  r.updatedAt = new Date().toISOString();
  store.write('usage.json', state);
  return true;
  });
}

function checkQuota(keyId) {
  return creditSummary(keyId);
}

function creditSummary(keyId) {
  return store.transaction(() => {
    const now = Date.now();
    const state = readUsageState();
    pruneReservations(state, now);
    const plan = effectivePlan(keyId);
    const balance = creditBalance(state, keyId, plan, now);
    const reserved = reservedCredits(state, keyId, now);
    const acc = account(keyId);
    const dailyRecord = state[keyId];
    const used = (dailyRecord && dailyRecord.date === today() ? Math.max(0, Number(dailyRecord.count) || 0) : 0) + reservedToday(state, keyId, now);
    store.write('usage.json', state);
    return {
      plan,
      remainingRequests: Number(plan && plan.requestsPerDay) === 0 ? null : Math.max(0, balance.remaining - reserved),
      balanceRequests: balance.remaining,
      reservedRequests: reserved,
      nextRenewalAt: new Date(balance.nextRenewalAt).toISOString(),
      secondsUntilRenewal: Math.max(0, Math.ceil((balance.nextRenewalAt - now) / 1000)),
      allowed: (!acc || acc.active !== false) &&
        (Number(plan && plan.requestsPerDay) === 0 || balance.remaining - reserved > 0),
      used,
      usedToday: used,
      limit: plan ? Number(plan.requestsPerDay) || 0 : 0
    };
  });
}

// Legacy helper retained for administrative scripts; request handlers use reservations.
function consume(keyId) {
  const reservation = reserveUsage(keyId);
  if (reservation.allowed) commitUsage(reservation.reservationId);
  return reservation;
}

function accountInfo(keyId) {
  const acc = ensureAccount(keyId);
  const plan = effectivePlan(keyId);
  const credits = creditSummary(keyId);
  return {
    keyId,
    plan: acc.plan,
    planName: plan ? plan.name : acc.plan,
    email: acc.email,
    active: acc.active !== false,
    validUntil: acc.validUntil || null,
    requestsPerDay: plan ? plan.requestsPerDay : 0,
    usedToday: usedToday(keyId),
    remainingRequests: credits.remainingRequests,
    nextRenewalAt: credits.nextRenewalAt,
    secondsUntilRenewal: credits.secondsUntilRenewal,
    publicBaseUrl: CONFIG.publicBaseUrl || '',
    checkout: CONFIG.billing && CONFIG.billing.enabled === true ? '/checkout' : null,
    billingEnabled: !!(CONFIG.billing && CONFIG.billing.enabled === true)
  };
}

function recordPayment(paymentId, data) {
  if (!paymentId) throw new Error('Payment ID is required');
  const all = store.read('payments.json', {});
  if (all[paymentId]) return all[paymentId];
  all[paymentId] = Object.assign({ createdAt: new Date().toISOString(), status: 'pending' }, data);
  store.write('payments.json', all);
  return all[paymentId];
}

function getPayment(paymentId) {
  return store.read('payments.json', {})[paymentId] || null;
}

function setPaymentStatus(paymentId, status) {
  const all = store.read('payments.json', {});
  if (all[paymentId] && all[paymentId].status !== 'succeeded') {
    all[paymentId].status = status;
    all[paymentId].updatedAt = new Date().toISOString();
    store.write('payments.json', all);
  }
}

function amountToMinorUnits(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value * 100);
  const text = String(value == null ? '' : value).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  return Math.round(Number(text) * 100);
}

function activatePayment(input) {
  return store.transaction(() => {
  const paymentId = String(input.paymentId || '');
  const allPayments = store.read('payments.json', {});
  const payment = allPayments[paymentId];
  if (!payment) return { ok: false, reason: 'payment_not_found' };
  if (payment.status === 'succeeded') return { ok: true, duplicate: true, account: account(payment.keyId) };
  if (payment.provider !== input.provider || payment.keyId !== input.keyId || payment.plan !== input.plan) {
    return { ok: false, reason: 'payment_metadata_mismatch' };
  }

  const expectedMinor = amountToMinorUnits(payment.amount);
  const actualMinor = input.amountMinor == null ? amountToMinorUnits(input.amount) : Number(input.amountMinor);
  if (!Number.isInteger(expectedMinor) || !Number.isInteger(actualMinor) || expectedMinor !== actualMinor ||
      String(payment.currency || '').toUpperCase() !== String(input.currency || '').toUpperCase()) {
    return { ok: false, reason: 'payment_amount_mismatch' };
  }
  if (!planInfo(payment.plan)) return { ok: false, reason: 'unknown_plan' };

  const now = Date.now();
  if (!payment.activation) {
    const acc = account(payment.keyId);
    const currentExpiry = acc && Date.parse(acc.validUntil);
    const startsAt = Number.isFinite(currentExpiry) && currentExpiry > now ? currentExpiry : now;
    payment.activation = {
      activatedAt: new Date(now).toISOString(),
      validUntil: new Date(startsAt + SUB_DAYS * 86400000).toISOString()
    };
    payment.status = 'activating';
    payment.updatedAt = new Date(now).toISOString();
    store.write('payments.json', allPayments);
  }

  const acc = ensureAccount(payment.keyId);
  acc.processedPayments = Array.isArray(acc.processedPayments) ? acc.processedPayments : [];
  if (!acc.processedPayments.includes(paymentId)) {
    acc.plan = payment.plan;
    acc.active = true;
    acc.validUntil = payment.activation.validUntil;
    acc.processedPayments.push(paymentId);
    saveAccount(payment.keyId, acc);
  }

  const latestPayments = store.read('payments.json', {});
  const latest = latestPayments[paymentId];
  if (latest) {
    latest.status = 'succeeded';
    latest.activatedAt = payment.activation.activatedAt;
    latest.updatedAt = new Date().toISOString();
    store.write('payments.json', latestPayments);
  }
  return { ok: true, duplicate: false, account: acc };
  });
}

function isWebhookEventProcessed(provider, eventId) {
  if (!eventId) return false;
  const events = store.read('webhook-events.json', {});
  return !!events[String(provider) + ':' + String(eventId)];
}

function recordWebhookEvent(provider, eventId, paymentId) {
  if (!eventId) return;
  const events = store.read('webhook-events.json', {});
  const now = Date.now();
  for (const id of Object.keys(events)) {
    if (now - Date.parse(events[id].processedAt || 0) > 90 * 24 * 60 * 60 * 1000) delete events[id];
  }
  events[String(provider) + ':' + String(eventId)] = {
    provider: String(provider), eventId: String(eventId), paymentId: paymentId || null,
    processedAt: new Date(now).toISOString()
  };
  store.write('webhook-events.json', events);
}

async function yookassaRequest(method, endpoint, body) {
  const shop = process.env.YOOKASSA_SHOP_ID;
  const secret = process.env.YOOKASSA_SECRET_KEY;
  if (!shop || !secret) throw new Error('YooKassa не настроен: задайте YOOKASSA_SHOP_ID и YOOKASSA_SECRET_KEY');
  const headers = {
    Authorization: 'Basic ' + Buffer.from(shop + ':' + secret).toString('base64'),
    'Content-Type': 'application/json',
    'Idempotence-Key': crypto.randomUUID()
  };
  const r = await fetch('https://api.yookassa.ru/v3' + endpoint, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000)
  });
  const text = await r.text().catch(() => '');
  let j = {};
  try { j = JSON.parse(text); } catch (e) {}
  if (!r.ok) throw new Error('YooKassa HTTP ' + r.status + ': ' + text.slice(0, 300));
  return j;
}

async function getYooKassaPayment(paymentId) {
  return yookassaRequest('GET', '/payments/' + encodeURIComponent(paymentId));
}

async function stripeRequest(endpoint, params) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('Stripe не настроен: задайте STRIPE_SECRET_KEY');
  const form = new URLSearchParams();
  Object.keys(params || {}).forEach(k => form.append(k, params[k]));
  const r = await fetch('https://api.stripe.com/v1' + endpoint, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    signal: AbortSignal.timeout(20000)
  });
  const text = await r.text().catch(() => '');
  let j = {};
  try { j = JSON.parse(text); } catch (e) {}
  if (!r.ok) throw new Error('Stripe HTTP ' + r.status + ': ' + text.slice(0, 300));
  return j;
}

function verifyStripeSignature(raw, header) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return false;
  let timestamp = '';
  const signatures = [];
  String(header || '').split(',').forEach(part => {
    const i = part.indexOf('=');
    if (i <= 0) return;
    const name = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (name === 't') timestamp = value;
    if (name === 'v1' && /^[a-f0-9]{64}$/i.test(value)) signatures.push(value);
  });
  const timestampSeconds = Number(timestamp);
  if (!Number.isSafeInteger(timestampSeconds) || !signatures.length ||
      Math.abs(Date.now() / 1000 - timestampSeconds) > 300) return false;
  const expected = crypto.createHmac('sha256', secret)
    .update(timestamp + '.' + raw.toString('utf8')).digest();
  return signatures.some(signature => {
    const candidate = Buffer.from(signature, 'hex');
    return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
  });
}

async function createCheckout(keyId, planId, provider) {
  const plan = planInfo(planId);
  if (!plan) throw new Error('Неизвестный план: ' + planId);
  const amount = provider === 'stripe' ? plan.price.usd : plan.price.rub;
  if (!amount) throw new Error('У плана нет цены для этого провайдера');

  if (provider === 'yookassa') {
    const j = await yookassaRequest('POST', '/payments', {
      amount: { value: Number(amount).toFixed(2), currency: 'RUB' },
      capture: true,
      confirmation: {
        type: 'redirect',
        return_url: CONFIG.returnUrl || CONFIG.publicBaseUrl || 'http://127.0.0.1:8787/success'
      },
      description: 'Nous Provider — ' + plan.name + ' (' + keyId + ')',
      metadata: { keyId, plan: planId }
    });
    recordPayment(j.id, { keyId, plan: planId, provider, amount, currency: 'RUB' });
    return { provider, paymentId: j.id, url: j.confirmation && j.confirmation.confirmation_url };
  }

  if (provider === 'stripe') {
    const j = await stripeRequest('/checkout/sessions', {
      mode: 'payment',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][product_data][name]': 'Nous Provider — ' + plan.name,
      'line_items[0][price_data][unit_amount]': String(Math.round(Number(amount) * 100)),
      'line_items[0][quantity]': '1',
      success_url: CONFIG.successUrl || CONFIG.publicBaseUrl || 'http://127.0.0.1:8787/success',
      'metadata[keyId]': keyId,
      'metadata[plan]': planId
    });
    recordPayment(j.id, { keyId, plan: planId, provider, amount, currency: 'USD' });
    return { provider, paymentId: j.id, url: j.url };
  }

  throw new Error('Неизвестный провайдер оплаты: ' + provider);
}

function stats() {
  const keys = store.read('api-keys.json', { keys: [] }).keys || [];
  const accounts = readAccounts();
  const usage = readUsage();
  const payments = store.read('payments.json', {});
  let paid = 0;
  Object.keys(accounts).forEach(id => { if (accounts[id].plan && accounts[id].plan !== 'free') paid++; });
  let requestsToday = 0;
  Object.keys(usage).forEach(id => { if (usage[id].date === today()) requestsToday += Number(usage[id].count) || 0; });
  return {
    keys: keys.length,
    paidAccounts: paid,
    requestsToday,
    payments: Object.keys(payments).length,
    plans: getPlans()
  };
}

module.exports = {
  CONFIG, getPlans, planInfo, ensureAccount, accountInfo, effectivePlan,
  checkQuota, reserveUsage, commitUsage, releaseUsage, consume,
  createCheckout, getYooKassaPayment, verifyStripeSignature,
  activatePayment, getPayment, setPaymentStatus,
  isWebhookEventProcessed, recordWebhookEvent, stats, store
};
