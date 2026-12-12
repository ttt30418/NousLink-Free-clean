'use strict';

const http = require('node:http');
const fs = require('node:fs');

function createHttpServer(dependencies) {
  const {
    HOST, PORT, applyCors, json, billing, rateLimit, readBody, createApiKey,
    log, requireAuth, currentKey, serveAdmin, adminHandler, isLocalDirect,
    serveStaticFrom, CONNECT_DIR, CONNECT_DATA_FILE, CABINET_DIR, onlineAuth, rotateOnlineUserKey, nous, handleChat,
    serveLanding, redact, localAccessEnabled
  } = dependencies;
  async function requireOnlineUser(req, res) {
    const match = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ''));
    if (!match) {
      json(res, 401, { error: { message: 'Войдите через Supabase Auth', type: 'online_auth_required' } });
      return null;
    }
    try {
      const user = await onlineAuth.verifyAccessToken(match[1].trim());
      if (!user) json(res, 401, { error: { message: 'Сессия истекла или недействительна. Войдите снова.', type: 'invalid_online_session' } });
      return user;
    } catch (error) {
      const notConfigured = error.code === 'AUTH_NOT_CONFIGURED';
      json(res, notConfigured ? 503 : 502, {
        error: {
          message: notConfigured ? 'Supabase Auth не настроен' : 'Сервис авторизации временно недоступен',
          type: notConfigured ? 'auth_not_configured' : 'auth_provider_unavailable'
        }
      });
      return null;
    }
  }
  const server = http.createServer((req, res) => {
  Promise.resolve().then(async () => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('content-security-policy', "default-src 'self'; img-src 'self' data:; connect-src 'self' https:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
  if (!applyCors(req, res)) {
    return json(res, 403, { error: { message: 'Origin is not allowed', type: 'cors_origin_denied' } });
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,accept,idempotency-key',
      'access-control-max-age': '86400'
    });
    res.end();
    return;
  }

  let url;
  try { url = new URL(req.url, 'http://' + (req.headers.host || HOST + ':' + PORT)); }
  catch (e) { return json(res, 400, { error: { message: 'Invalid request URL', type: 'invalid_url' } }); }
  if (url.pathname === '/auth/config' && req.method === 'GET') {
    return json(res, 200, onlineAuth.config());
  }
  if ((url.pathname === '/cabinet' || url.pathname === '/cabinet/' || url.pathname === '/cabinet/index.html') &&
      (req.method === 'GET' || req.method === 'HEAD')) {
    return serveStaticFrom(CABINET_DIR, req, res, url, ['/cabinet', '/index.html']);
  }
  if (url.pathname.startsWith('/v1/')) {
    const security = billing.CONFIG.security || {};
    const max = Number(security.requestsPerIpPerMinute) || 120;
    const ip = rateLimit.clientAddress(req, billing.CONFIG.registration && billing.CONFIG.registration.trustCloudflareIpHeader);
    const limited = rateLimit.takeMemoryLimit('api', ip, max, 60 * 1000);
    if (!limited.allowed) {
      res.setHeader('retry-after', String(limited.retryAfterSec));
      return json(res, 429, { error: { message: 'Too many requests from this IP', type: 'rate_limit_exceeded' } });
    }
  }

  // Supabase Auth confirms the email/password identity before NousLink issues a personal API key.
  if (url.pathname === '/register' && req.method === 'POST') {
    const user = await requireOnlineUser(req, res);
    if (!user) return;
    const linkedUsers = billing.store.read('online-users.json', {});
    if (linkedUsers[user.id]) {
      const existing = billing.accountInfo(linkedUsers[user.id].keyId);
      return json(res, 200, {
        apiKey: null,
        keyId: linkedUsers[user.id].keyId,
        plan: existing.plan,
        alreadyRegistered: true,
        account: '/cabinet/data',
        remainingRequests: existing.remainingRequests,
        nextRenewalAt: existing.nextRenewalAt,
        note: 'Ключ уже создан и повторно не отображается. При необходимости выпустите новый в личном кабинете.'
      });
    }
    const registration = rateLimit.takeRegistrationSlot(req, billing.CONFIG);
    if (!registration.allowed) {
      const disabled = registration.reason === 'registration_disabled';
      const verificationUnavailable = registration.reason === 'email_verification_unavailable';
      if (registration.retryAfterSec) res.setHeader('retry-after', String(registration.retryAfterSec));
      return json(res, disabled ? 403 : verificationUnavailable ? 503 : 429, {
        error: {
          message: disabled ? 'Регистрация временно отключена' :
            verificationUnavailable ? 'Регистрация требует email-подтверждения, которое ещё не настроено' :
              'Достигнут лимит регистраций с этого IP. Повторите позже.',
          type: disabled ? 'registration_disabled' : verificationUnavailable ? 'verification_unavailable' : 'rate_limit_exceeded'
        }
      });
    }
    try {
      const raw = await readBody(req, 64 * 1024);
      let body = {};
      try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch (e) { return json(res, 400, { error: { message: 'Invalid JSON body' } }); }
      const created = await createApiKey(body.name || body.label || user.email || 'NousLink user', user);
      if (created.alreadyRegistered) {
        const existing = billing.accountInfo(created.id);
        return json(res, 200, { apiKey: null, keyId: created.id, plan: existing.plan, alreadyRegistered: true, account: '/cabinet/data' });
      }
      billing.ensureAccount(created.id, 'free');
      const account = billing.accountInfo(created.id);
      return json(res, 200, {
        apiKey: created.key,
        keyId: created.id,
        plan: 'free',
        account: '/cabinet/data',
        remainingRequests: account.remainingRequests,
        nextRenewalAt: account.nextRenewalAt,
        note: 'Ключ показывается только сейчас. Передавайте его как Authorization: Bearer <apiKey>'
      });
    } catch (e) {
      log('register error: ' + e.message);
      return json(res, 500, { error: { message: 'Cannot register key' } });
    }
  }

  if (url.pathname === '/cabinet/data' && req.method === 'GET') {
    const user = await requireOnlineUser(req, res);
    if (!user) return;
    const linkedUsers = billing.store.read('online-users.json', {});
    const linked = linkedUsers[user.id];
    if (!linked) return json(res, 200, { registered: false, email: user.email, requestsPerDay: 50 });
    const keys = billing.store.read('api-keys.json', { keys: [] }).keys || [];
    const key = keys.find(item => item.id === linked.keyId && !item.disabled);
    return json(res, 200, Object.assign({ registered: true, hasApiKey: !!key, email: user.email }, billing.accountInfo(linked.keyId)));
  }

  if (url.pathname === '/cabinet/key/rotate' && req.method === 'POST') {
    const user = await requireOnlineUser(req, res);
    if (!user) return;
    try {
      const created = await rotateOnlineUserKey(user);
      if (!created) return json(res, 404, { error: { message: 'Сначала создайте API-ключ в кабинете', type: 'api_key_not_found' } });
      return json(res, 200, { apiKey: created.key, keyId: created.id, note: 'Сохраните новый ключ сейчас. Старый ключ отключён.' });
    } catch (error) {
      log('online key rotation failed: ' + error.message);
      return json(res, 500, { error: { message: 'Не удалось заменить API-ключ', type: 'key_rotation_failed' } });
    }
  }

  // ---- Биллинг: checkout, аккаунт, webhooks, админ-API ----
  if (url.pathname === '/checkout' && req.method === 'POST') {
    if (!(await requireAuth(req, res))) return;
    if (!billing.CONFIG.billing || billing.CONFIG.billing.enabled !== true) {
      return json(res, 503, { error: { message: 'Платные тарифы пока не подключены. Бесплатный тариф доступен после регистрации.', type: 'billing_unavailable' } });
    }
    const rec = currentKey(req);
    if (!rec) {
      return json(res, 403, { error: { message: 'Локальный доступ не привязан к аккаунту. Используйте персональный API-ключ.', type: 'local_access_no_account' } });
    }
    try {
      const raw = await readBody(req, 16 * 1024);
      let body = {};
      try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch (e) { return json(res, 400, { error: { message: 'Invalid JSON' } }); }
      const provider = String(body.provider || 'yookassa').toLowerCase();
      const plan = String(body.plan || 'pro').toLowerCase();
      const out = await billing.createCheckout(rec.id, plan, provider);
      log('checkout ' + out.provider + ' ' + plan + ' for ' + rec.id + ' payment=' + out.paymentId);
      return json(res, 200, out);
    } catch (e) {
      log('checkout error: ' + e.message);
      return json(res, 400, { error: { message: e.message, type: 'checkout_error' } });
    }
  }

  if (url.pathname === '/account' && req.method === 'GET') {
    if (!(await requireAuth(req, res))) return;
    const rec = currentKey(req);
    if (!rec) {
      const free = billing.getPlans().free || {};
      return json(res, 200, {
        keyId: null,
        plan: 'free',
        planName: free.name || 'Free',
        active: true,
        requestsPerDay: Number(free.requestsPerDay) || 0,
        localAccess: true,
        billingEnabled: false,
        note: 'Локальный доступ не привязан к онлайн-аккаунту; баланс не учитывается.'
      });
    }
    return json(res, 200, billing.accountInfo(rec.id));
  }

  if (url.pathname === '/plans' && req.method === 'GET') {
    const enabled = !!(billing.CONFIG.billing && billing.CONFIG.billing.enabled === true);
    const plans = billing.getPlans();
    return json(res, 200, { plans: enabled ? plans : { free: plans.free }, billingEnabled: enabled });
  }

  if ((url.pathname === '/webhooks/yookassa' || url.pathname === '/webhooks/stripe') &&
      !(billing.CONFIG.billing && billing.CONFIG.billing.enabled === true)) {
    return json(res, 503, { error: { message: 'Платёжные тарифы пока не подключены', type: 'billing_unavailable' } });
  }

  if (url.pathname === '/success' && req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    return res.end('<!doctype html><meta charset="utf-8"><title>Оплата</title><h1>Оплата принята</h1><p>Подписка активируется после webhook от платёжной системы. Проверьте /account с вашим API-ключом.</p>');
  }

  if (url.pathname === '/webhooks/yookassa' && req.method === 'POST') {
    try {
      const raw = await readBody(req, 256 * 1024);
      let ev = {};
      try { ev = JSON.parse(raw.toString('utf8') || '{}'); } catch (e) { return json(res, 400, { error: { message: 'Invalid JSON' } }); }
      const obj = ev.object || {};
      const id = obj.id || (ev.meta && ev.meta.payment_id);
      if (!id) return json(res, 200, { ok: true, ignored: true });
      if (billing.isWebhookEventProcessed('yookassa', ev.id)) return json(res, 200, { ok: true, duplicate: true });

      // Verify status and amount against the payment provider, not the webhook body.
      const payment = await billing.getYooKassaPayment(id);
      billing.store.transaction(() => {
        if (payment.status === 'succeeded') {
          const meta = payment.metadata || {};
          const result = billing.activatePayment({
            paymentId: id,
            provider: 'yookassa',
            keyId: meta.keyId,
            plan: meta.plan,
            amount: payment.amount && payment.amount.value,
            currency: payment.amount && payment.amount.currency
          });
          if (!result.ok) log('yookassa activation rejected: payment=' + id + ' reason=' + result.reason);
          else log('yookassa payment applied: ' + id + (result.duplicate ? ' (duplicate)' : ''));
        } else {
          billing.setPaymentStatus(id, payment.status || 'unknown');
        }
        billing.recordWebhookEvent('yookassa', ev.id, id);
      });
      return json(res, 200, { ok: true });
    } catch (e) {
      log('yookassa webhook error: ' + e.message);
      return json(res, 500, { error: { message: 'Webhook processing failed' } });
    }
  }

  if (url.pathname === '/webhooks/stripe' && req.method === 'POST') {
    const raw = await readBody(req, 1024 * 1024);
    if (!billing.verifyStripeSignature(raw, req.headers['stripe-signature'])) {
      log('stripe webhook: bad signature');
      return json(res, 400, { error: { message: 'Invalid signature' } });
    }
    let ev = {};
    try { ev = JSON.parse(raw.toString('utf8') || '{}'); } catch (e) { return json(res, 400, { error: { message: 'Invalid JSON' } }); }
    if (billing.isWebhookEventProcessed('stripe', ev.id)) return json(res, 200, { ok: true, duplicate: true });

    billing.store.transaction(() => {
      let paymentId = null;
      if (ev.type === 'checkout.session.completed') {
        const obj = (ev.data && ev.data.object) || {};
        paymentId = obj.id || null;
        const meta = obj.metadata || {};
        if (obj.payment_status === 'paid' && meta.keyId && meta.plan) {
          const result = billing.activatePayment({
            paymentId: obj.id,
            provider: 'stripe',
            keyId: meta.keyId,
            plan: meta.plan,
            amountMinor: obj.amount_total,
            currency: String(obj.currency || '').toUpperCase()
          });
          if (!result.ok) log('stripe activation rejected: payment=' + obj.id + ' reason=' + result.reason);
          else log('stripe payment applied: ' + obj.id + (result.duplicate ? ' (duplicate)' : ''));
        }
      }
      billing.recordWebhookEvent('stripe', ev.id, paymentId);
    });
    return json(res, 200, { ok: true });
  }

  if ((req.method === 'GET' || req.method === 'HEAD') &&
      (url.pathname === '/admin' || url.pathname === '/admin/' || url.pathname === '/admin/index.html')) {
    return serveAdmin(req, res, url);
  }

  if (url.pathname.startsWith('/admin/')) {
      return adminHandler(req, res, url);
    }
  
    // Страница с данными для стороннего приложения (только с этого компьютера).
  if ((req.method === 'GET' || req.method === 'HEAD') &&
      (url.pathname === '/connect' || url.pathname === '/connect/' || url.pathname === '/connect/index.html')) {
    if (!isLocalDirect(req)) return json(res, 403, { error: { message: 'Страница доступна только с компьютера с мостом' } });
    return serveStaticFrom(CONNECT_DIR, req, res, url, ['/connect', '/index.html']);
  }

  if (url.pathname === '/connect-data' && req.method === 'GET') {
    if (!isLocalDirect(req)) return json(res, 403, { error: { message: 'Only from local machine' } });
    try {
      const data = JSON.parse(fs.readFileSync(CONNECT_DATA_FILE, 'utf8'));
      return json(res, 200, data);
    } catch (e) {
      return json(res, 404, { error: { message: 'Нет данных подключения — запустите start_cloudflare_tunnel.bat' } });
    }
  }

  if (url.pathname === '/health') {
    return json(res, 200, {
      ok: true,
      status: nous.session && nous.session.status ? nous.session.status : 'new',
      challengeRequired: !!(nous.session && nous.session.challengeUrl),
      localAccessEnabled: localAccessEnabled === true,
      model: 'nous/welcome',
      host: HOST,
      port: PORT
    });
  }

  if (url.pathname === '/ready') {
    const expiresAt = nous.session && Number(nous.session.expiresAt);
    const ready = !!(nous.session && nous.session.accessToken && Number.isFinite(expiresAt) && expiresAt > Date.now() && !nous.session.challengeUrl);
    return json(res, ready ? 200 : 503, { ok: ready, ready, upstream: 'unknown' });
  }

  if (url.pathname === '/v1/models') {
    if (!(await requireAuth(req, res))) return;
    return json(res, 200, {
      object: 'list',
      data: [
        { id: 'nous/welcome', object: 'model', owned_by: 'nous', name: 'Nous Welcome' }
      ]
    });
  }

  if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
    if (!(await requireAuth(req, res))) return;
    const rec = currentKey(req);
    if (rec) {
      const reservation = billing.reserveUsage(rec.id);
      if (!reservation.allowed) {
        const inactive = reservation.reason === 'account_disabled';
        return json(res, inactive ? 403 : 429, {
          error: {
            message: inactive ? 'Аккаунт отключён' : 'Баланс запросов исчерпан. Новые запросы будут добавлены при следующем ежедневном начислении.',
            type: inactive ? 'account_disabled' : 'quota_exceeded'
          },
          plan: reservation.plan && reservation.plan.id,
          used: reservation.used,
          limit: reservation.limit,
          remainingRequests: reservation.remaining,
          nextRenewalAt: reservation.nextRenewalAt
        });
      }
      return handleChat(req, res, reservation.reservationId);
    }
    return handleChat(req, res, null);
  }

  if ((req.method === 'GET' || req.method === 'HEAD') &&
      (url.pathname === '/' || url.pathname === '/index.html' ||
       url.pathname === '/landing' || url.pathname === '/landing/' ||
       url.pathname.indexOf('/landing/') === 0)) {
    return serveLanding(req, res, url);
  }

  return json(res, 404, { error: { message: 'Not found', type: 'not_found' } });
  }).catch(e => {
    log('request handler error: ' + redact(e && e.message));
    if (res.destroyed || res.writableEnded) return;
    if (!res.headersSent) {
      const tooLarge = e && e.code === 'PAYLOAD_TOO_LARGE';
      return json(res, tooLarge ? 413 : 500, {
        error: { message: tooLarge ? 'Request body is too large' : 'Request could not be processed', type: 'request_error' }
      });
    }
    res.end();
  });
});
  return server;
}

module.exports = { createHttpServer };
