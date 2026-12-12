'use strict';

const fs = require('node:fs');

function createAdminHandler({ billing, rateLimit, requireAdmin, readBody, createApiKey, readKeys, readOwnerPrompt, writeOwnerPrompt, log, json, host, port, logFile, keysFile, model }) {
  function audit(req, action, details = {}) {
    billing.store.appendAuditEvent({
      timestamp: new Date().toISOString(),
      action,
      address: rateLimit.clientAddress(req, billing.CONFIG.registration && billing.CONFIG.registration.trustCloudflareIpHeader),
      keyId: details.keyId || null,
      plan: details.plan || null,
      enabled: typeof details.enabled === 'boolean' ? details.enabled : null
    });
  }

  async function handle(req, res, url) {
    if (!requireAdmin(req, res)) return;
    if (url.pathname === '/admin/stats' && req.method === 'GET') return json(res, 200, billing.stats());
    if (url.pathname === '/admin/logs' && req.method === 'GET') {
      try {
        const raw = fs.readFileSync(logFile, 'utf8');
        return json(res, 200, { text: raw.split(/\r?\n/).filter(Boolean).slice(-200).join('\n') });
      } catch (error) { return json(res, 200, { text: '' }); }
    }
    if (url.pathname === '/admin/env' && req.method === 'GET') {
      return json(res, 200, {
        yookassaConfigured: !!(process.env.YOOKASSA_SHOP_ID && process.env.YOOKASSA_SECRET_KEY),
        stripeConfigured: !!process.env.STRIPE_SECRET_KEY,
        stripeWebhookConfigured: !!process.env.STRIPE_WEBHOOK_SECRET,
        onlineAuthConfigured: !!(process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY),
        adminTokenConfigured: !!process.env.BOSS_ADMIN_TOKEN,
        registrationEnabled: billing.CONFIG.registration.enabled !== false,
        host, port, model, keysFile, logFile
      });
    }
    if (url.pathname === '/admin/prompt' && req.method === 'GET') {
      return json(res, 200, { prompt: readOwnerPrompt() });
    }
    if (url.pathname === '/admin/prompt' && req.method === 'POST') {
      const raw = await readBody(req, 64 * 1024);
      let body = {};
      try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch (error) { return json(res, 400, { error: { message: 'Invalid JSON' } }); }
      writeOwnerPrompt(body.prompt);
      audit(req, 'prompt.updated');
      log('owner prompt updated (' + readOwnerPrompt().length + ' chars)');
      return json(res, 200, { ok: true, length: readOwnerPrompt().length });
    }
    if (url.pathname === '/admin/keys' && req.method === 'GET') {
      const keys = billing.store.read('api-keys.json', { keys: [] }).keys || [];
      const accounts = billing.store.read('accounts.json', {});
      const usage = billing.store.read('usage.json', {});
      const date = new Date().toISOString().slice(0, 10);
      return json(res, 200, { keys: keys.map(key => ({
        id: key.id,
        name: key.name,
        disabled: !!key.disabled,
        plan: accounts[key.id] && accounts[key.id].plan,
        usedToday: usage[key.id] && usage[key.id].date === date ? usage[key.id].count : 0
      })) });
    }
    if (url.pathname === '/admin/key/create' && req.method === 'POST') {
      const raw = await readBody(req, 16 * 1024);
      let body = {};
      try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch (error) { return json(res, 400, { error: { message: 'Invalid JSON' } }); }
      const name = String(body.name || '').trim();
      const plan = body.plan || 'free';
      if (!name || name.length > 80) return json(res, 400, { error: { message: 'Name must contain 1 to 80 characters' } });
      if (!billing.planInfo(plan)) return json(res, 400, { error: { message: 'Unknown plan' } });
      if (plan !== 'free' && !(billing.CONFIG.billing && billing.CONFIG.billing.enabled === true)) return json(res, 503, { error: { message: 'Paid plans are not enabled' } });
      const created = await createApiKey(name);
      if (plan !== 'free') {
        billing.store.transaction(() => {
          const accounts = billing.store.read('accounts.json', {});
          const account = accounts[created.id] || billing.ensureAccount(created.id, plan);
          account.plan = plan;
          accounts[created.id] = account;
          billing.store.write('accounts.json', accounts);
        });
      }
      audit(req, 'key.created', { keyId: created.id, plan });
      return json(res, 201, { ok: true, keyId: created.id, apiKey: created.key, plan });
    }
    if (url.pathname === '/admin/backup' && req.method === 'POST') {
      const snapshot = billing.store.backup();
      audit(req, 'backup.created');
      log('admin created database backup ' + snapshot);
      return json(res, 201, { ok: true, file: require('node:path').basename(snapshot) });
    }
    if (url.pathname === '/admin/payments' && req.method === 'GET') {
      return json(res, 200, { payments: billing.store.read('payments.json', {}) });
    }
    if (url.pathname === '/admin/key/update' && req.method === 'POST') {
      const raw = await readBody(req, 16 * 1024);
      let body = {};
      try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch (error) { return json(res, 400, { error: { message: 'Invalid JSON' } }); }
      if (body.plan && !billing.planInfo(body.plan)) return json(res, 400, { error: { message: 'Unknown plan' } });
      if (body.plan && body.plan !== 'free' && !(billing.CONFIG.billing && billing.CONFIG.billing.enabled === true)) return json(res, 503, { error: { message: 'Paid plans are not enabled' } });
      if (body.active !== undefined && typeof body.active !== 'boolean') return json(res, 400, { error: { message: 'active must be a boolean' } });
      if (body.validUntil != null && (typeof body.validUntil !== 'string' || !Number.isFinite(Date.parse(body.validUntil)))) return json(res, 400, { error: { message: 'validUntil must be a date string or null' } });
      const keys = billing.store.read('api-keys.json', { keys: [] });
      const record = (keys.keys || []).find(key => key.id === body.keyId);
      if (!record) return json(res, 404, { error: { message: 'Key not found' } });
      billing.store.transaction(() => {
        if (typeof body.disabled === 'boolean') record.disabled = body.disabled;
        billing.store.write('api-keys.json', keys);
        if (body.plan) {
          const accounts = billing.store.read('accounts.json', {});
          const account = accounts[record.id] || billing.ensureAccount(record.id, body.plan);
          account.plan = body.plan;
          account.active = body.active !== false;
          account.validUntil = body.validUntil || null;
          accounts[record.id] = account;
          billing.store.write('accounts.json', accounts);
        }
        audit(req, 'key.updated', { keyId: record.id, plan: body.plan, enabled: typeof body.disabled === 'boolean' ? !body.disabled : undefined });
      });
      log('admin updated key ' + record.id);
      return json(res, 200, { ok: true, keyId: record.id });
    }
    if (url.pathname === '/admin/key/rotate' && req.method === 'POST') {
      const raw = await readBody(req, 16 * 1024);
      let body = {};
      try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch (error) { return json(res, 400, { error: { message: 'Invalid JSON' } }); }
      const oldRecord = readKeys().keys.find(key => key.id === body.keyId);
      if (!oldRecord) return json(res, 404, { error: { message: 'Key not found' } });
      const accounts = billing.store.read('accounts.json', {});
      const usage = billing.store.read('usage.json', {});
      const onlineUsers = billing.store.read('online-users.json', {});
      const priorAccount = accounts[oldRecord.id] ? JSON.parse(JSON.stringify(accounts[oldRecord.id])) : null;
      const priorUsage = usage[oldRecord.id] ? JSON.parse(JSON.stringify(usage[oldRecord.id])) : null;
      const created = await createApiKey(String(oldRecord.name || 'key').slice(0, 60) + ' (rotated)');
      billing.store.transaction(() => {
        const latestKeys = readKeys();
        const latestOldRecord = latestKeys.keys.find(key => key.id === oldRecord.id);
        if (!latestOldRecord) throw new Error('Key disappeared during rotation');
        latestOldRecord.disabled = true;
        billing.store.write('api-keys.json', latestKeys);
        const latestAccounts = billing.store.read('accounts.json', {});
        const transferredAccount = priorAccount || latestAccounts[created.id] || { keyId: created.id, plan: 'free', active: true, validUntil: null };
        transferredAccount.keyId = created.id;
        delete latestAccounts[oldRecord.id];
        latestAccounts[created.id] = transferredAccount;
        billing.store.write('accounts.json', latestAccounts);
        if (usage._reservations) {
          for (const reservation of Object.values(usage._reservations)) {
            if (reservation && reservation.keyId === oldRecord.id && reservation.status === 'reserved') reservation.keyId = created.id;
          }
        }
        if (usage._balances && usage._balances[oldRecord.id]) {
          usage._balances[created.id] = usage._balances[oldRecord.id];
          delete usage._balances[oldRecord.id];
        }
        delete usage[oldRecord.id];
        if (priorUsage) usage[created.id] = priorUsage;
        billing.store.write('usage.json', usage);
        for (const user of Object.values(onlineUsers)) {
          if (user && user.keyId === oldRecord.id) user.keyId = created.id;
        }
        billing.store.write('online-users.json', onlineUsers);
        audit(req, 'key.rotated', { keyId: oldRecord.id });
      });
      log('admin rotated key ' + oldRecord.id + ' to ' + created.id);
      return json(res, 200, { ok: true, oldKeyId: oldRecord.id, keyId: created.id, apiKey: created.key, note: 'Copy this key now; it is shown only once.' });
    }
    if (url.pathname === '/admin/registration' && req.method === 'POST') {
      const raw = await readBody(req, 16 * 1024);
      let body = {};
      try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch (error) { return json(res, 400, { error: { message: 'Invalid JSON' } }); }
      if (typeof body.enabled !== 'boolean') return json(res, 400, { error: { message: 'enabled must be a boolean' } });
      billing.CONFIG.registration = Object.assign({}, billing.CONFIG.registration, { enabled: body.enabled });
      const configFile = billing.store.file('config.json');
      const tempFile = configFile + '.tmp';
      fs.writeFileSync(tempFile, JSON.stringify(billing.CONFIG, null, 2), 'utf8');
      fs.renameSync(tempFile, configFile);
      audit(req, 'registration.changed', { enabled: body.enabled });
      return json(res, 200, { ok: true, enabled: body.enabled });
    }
    if (url.pathname === '/admin/audit' && req.method === 'GET') {
      return json(res, 200, { events: billing.store.readAuditEvents(200) });
    }
    return json(res, 404, { error: { message: 'Not found' } });
  }

  return handle;
}

module.exports = { createAdminHandler };
