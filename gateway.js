'use strict';

/**
 * Local Nous Portal gateway for OpenCode / BossDesktop.
 *
 * Keeps an anonymous Nous profile and a short-lived inference access token,
 * refreshes it automatically, and exposes an OpenAI-compatible /v1 endpoint.
 * The real Bearer token never goes to OpenCode; OpenCode only talks to
 * http://127.0.0.1:8787/v1 with a dummy key.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');
const { execFile } = require('node:child_process');
const billing = require('./lib/billing');
const rateLimit = require('./lib/rate-limit');
const { createCompletionTracker } = require('./lib/stream-completion');
const { createSecurity } = require('./lib/security');
const { createOnlineAuth } = require('./lib/online-auth');
const { createNousClient, DEFAULT_BASE, USER_AGENT } = require('./lib/nous-client');
const { createAdminHandler } = require('./lib/admin');
const { createHttpServer } = require('./lib/http-server');
const { createBrowserOpener } = require('./lib/browser-opener');
const scryptAsync = promisify(crypto.scrypt);

const PORT = Number(process.env.BOSS_PORT || 8787);
const HOST = process.env.BOSS_HOST || '127.0.0.1';
const IS_LOOPBACK_HOST = ['127.0.0.1', '::1', 'localhost', '::ffff:127.0.0.1'].includes(HOST.toLowerCase());
const REQUIRES_STRONG_ADMIN_TOKEN = !IS_LOOPBACK_HOST || process.env.BOSS_REQUIRE_ADMIN_TOKEN === '1';
// The dummy local credential is only available in ordinary loopback mode.
// Tunnel/proxy launches set BOSS_REQUIRE_ADMIN_TOKEN=1 to disable all local-only trust paths.
const ALLOW_LOCAL_ACCESS = IS_LOOPBACK_HOST && !REQUIRES_STRONG_ADMIN_TOKEN;
const ROOT = __dirname;
const DATA_ROOT = billing.store.ROOT;
const SESSION_FILE = billing.store.file('nous-session.json');
const LOG_DIR = path.join(DATA_ROOT, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'gateway.log');
const KEYS_FILE = billing.store.file('api-keys.json');
const OWNER_PROMPT_FILE = path.join(ROOT, 'owner-prompt.txt');
const LANDING_DIR = path.join(ROOT, 'landing');
const ADMIN_DIR = path.join(ROOT, 'admin');
const CONNECT_DIR = path.join(ROOT, 'connect');
const CABINET_DIR = path.join(ROOT, 'cabinet');
const CONNECT_DATA_FILE = billing.store.file('connect-data.json');
const LANDING_MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};
const LOCAL_KEY = process.env.BOSS_LOCAL_KEY || 'local-gateway';
const KEY_PREFIX = 'nb_';

const GATEWAY_MAX_QUEUE_WAIT = 120000;
const MAX_429_ATTEMPTS = 3;
const MAX_429_WAIT_SEC = 45;
const CONNECT_URL = process.env.BOSS_NOUS_CONNECT_URL || 'https://portal.nousresearch.com';
const browserOpener = createBrowserOpener({ log, execFile, env: process.env, platform: process.platform });

function openConnectPage(reason) {
  return browserOpener.openThrottled(CONNECT_URL, reason);
}

// Точная ссылка на проверку Nous открывается в браузере при любом обнаружении
// challenge — как при запуске, так и во время работы шлюза.
function openChallengePage(url, reason) {
  return browserOpener.openChallenge(url, reason);
}

let cooldownUntil = 0;
let activeGatewayTasks = 0;
const gatewayQueue = [];

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, timeoutMs));
  return fetch(url, Object.assign({}, options, { signal: controller.signal }))
    .finally(() => clearTimeout(timer));
}

function pumpGatewayQueue() {
  if (activeGatewayTasks > 0 || gatewayQueue.length === 0) return;
  const entry = gatewayQueue.shift();
  clearTimeout(entry.timer);
  activeGatewayTasks++;
  Promise.resolve()
    .then(entry.task)
    .then(entry.resolve, entry.reject)
    .finally(() => {
      activeGatewayTasks--;
      pumpGatewayQueue();
    });
}

function runGatewayTask(task, maxWait = GATEWAY_MAX_QUEUE_WAIT) {
  return new Promise((resolve, reject) => {
    const entry = { task, resolve, reject, timer: null };
    entry.timer = setTimeout(() => {
      const idx = gatewayQueue.indexOf(entry);
      if (idx >= 0) {
        gatewayQueue.splice(idx, 1);
        reject(Object.assign(new Error('Nous gateway: queue timeout'), { code: 'QUEUE_TIMEOUT' }));
      }
    }, maxWait);
    gatewayQueue.push(entry);
    pumpGatewayQueue();
  });
}

async function parseHttpError(r) {
  const text = await r.text().catch(() => '');
  let j = {};
  try { j = JSON.parse(text); } catch (e) {}
  let retryAfter = null;
  const header = Number(r.headers.get('retry-after'));
  if (Number.isFinite(header) && header > 0) retryAfter = header;
  if ((retryAfter === null || retryAfter <= 0) && j && Number.isFinite(Number(j.retry_after)) && Number(j.retry_after) > 0) {
    retryAfter = Number(j.retry_after);
  }
  const alternates = j && Array.isArray(j.alternates) ? j.alternates : [];
  return { text, json: j, retryAfter, alternates };
}

async function withRetries(initialToken, call) {
  let token = initialToken;
  let attempt = 0;
  let refreshed = false;

  while (attempt < MAX_429_ATTEMPTS) {
    if (cooldownUntil > Date.now()) {
      const wait = cooldownUntil - Date.now();
      log('gateway cooldown: waiting ' + Math.ceil(wait / 1000) + 's before request');
      await sleep(wait);
    }

    const r = await call(token);

    if (r.status === 429) {
      const info = await parseHttpError(r);
      const wait = info.retryAfter
        ? Math.max(1, Math.min(MAX_429_WAIT_SEC, info.retryAfter))
        : Math.min(30, Math.pow(2, attempt));
      cooldownUntil = Date.now() + wait * 1000;
      log('inference 429 attempt ' + (attempt + 1) + '/' + MAX_429_ATTEMPTS +
        (info.retryAfter ? ' retry_after=' + info.retryAfter : ''));
      if (attempt >= MAX_429_ATTEMPTS - 1) {
        const err = new Error('Nous inference HTTP 429');
        err.status = 429;
        err.retryAfter = info.retryAfter;
        err.alternates = info.alternates;
        openConnectPage('429 retries exhausted');
        throw err;
      }
      await sleep((wait * 1000) + Math.random() * 400);
      attempt++;
      continue;
    }

    if (r.status === 401 && !refreshed) {
      refreshed = true;
      log('inference 401; refreshing token once');
      token = await nous.ensureToken(true);
      continue;
    }

    if (r.ok) cooldownUntil = 0;
    return r;
  }

  throw new Error('Nous inference: too many attempts');
}

fs.mkdirSync(LOG_DIR, { recursive: true, mode: 0o700 });

const LOG_MAX_BYTES = 5 * 1024 * 1024;
const LOG_BACKUP_COUNT = 3;
function rotateLogIfNeeded(incomingBytes) {
  try {
    if (fs.statSync(LOG_FILE).size + incomingBytes <= LOG_MAX_BYTES) return;
  } catch (e) { return; }
  try { fs.rmSync(LOG_FILE + '.' + LOG_BACKUP_COUNT, { force: true }); } catch (e) {}
  for (let i = LOG_BACKUP_COUNT - 1; i >= 1; i--) {
    try { fs.renameSync(LOG_FILE + '.' + i, LOG_FILE + '.' + (i + 1)); } catch (e) {}
  }
  try { fs.renameSync(LOG_FILE, LOG_FILE + '.1'); } catch (e) {}
}

function log(line) {
  const ts = new Date().toISOString();
  const line2 = JSON.stringify({ timestamp: ts, level: 'info', message: redact(line) });
  console.log(line2);
  try {
    const bytes = Buffer.byteLength(line2 + '\n');
    rotateLogIfNeeded(bytes);
    fs.appendFileSync(LOG_FILE, line2 + '\n', { mode: 0o600 });
  } catch (e) {}
}

const nous = createNousClient({
  sessionFile: SESSION_FILE, log, fetchWithTimeout,
  openChallengeUrl: (url, reason) => openChallengePage(url, reason)
});
const onlineAuth = createOnlineAuth({ fetchWithTimeout });

/* ---- API keys: саморегистрация, в файле хранятся только соли и хэши ---- */
function readKeys() {
  const keys = billing.store.read('api-keys.json', { keys: [] });
  return keys && Array.isArray(keys.keys) ? keys : { keys: [] };
}

function saveKeys(store) {
  billing.store.write('api-keys.json', store);
}

async function hashKey(key, saltB64) {
  const result = await scryptAsync(String(key), Buffer.from(saltB64, 'base64'), 64);
  return result.toString('base64');
}

async function createApiKey(name, onlineUser = null) {
  const id = 'key_' + crypto.randomBytes(6).toString('hex');
  const key = KEY_PREFIX + id + '_' + crypto.randomBytes(32).toString('base64url');
  const salt = crypto.randomBytes(16).toString('base64');
  const hash = await hashKey(key, salt);
  const result = billing.store.transaction(() => {
    if (onlineUser) {
      const users = billing.store.read('online-users.json', {});
      if (users[onlineUser.id]) return { id: users[onlineUser.id].keyId, key: null, alreadyRegistered: true };
    }
    const keys = readKeys();
    keys.keys.push({
      id,
      name: String(name || '').slice(0, 80),
      salt,
      hash,
      createdAt: new Date().toISOString(),
      disabled: false,
      ...(onlineUser ? { userId: onlineUser.id } : {})
    });
    saveKeys(keys);
    billing.ensureAccount(id, 'free');
    if (onlineUser) {
      const users = billing.store.read('online-users.json', {});
      users[onlineUser.id] = { keyId: id, email: onlineUser.email || '', createdAt: new Date().toISOString() };
      billing.store.write('online-users.json', users);
      const accounts = billing.store.read('accounts.json', {});
      if (accounts[id]) {
        accounts[id].email = onlineUser.email || '';
        accounts[id].userId = onlineUser.id;
        billing.store.write('accounts.json', accounts);
      }
    }
    return { key, id, alreadyRegistered: false };
  });
  if (!result.alreadyRegistered) log('issued api key ' + result.id + ' name=' + String(name || '-').slice(0, 80));
  return result;
}

async function rotateOnlineUserKey(user) {
  const users = billing.store.read('online-users.json', {});
  const linked = users[user.id];
  if (!linked) return null;
  const oldId = linked.keyId;
  const oldRecord = readKeys().keys.find(record => record.id === oldId);
  if (!oldRecord) return null;
  const created = await createApiKey(String(oldRecord.name || user.email || 'user').slice(0, 60) + ' (rotated)');
  billing.store.transaction(() => {
    const keys = readKeys();
    const previous = keys.keys.find(record => record.id === oldId);
    if (!previous) throw new Error('Previous key disappeared during rotation');
    previous.disabled = true;
    saveKeys(keys);
    const accounts = billing.store.read('accounts.json', {});
    const account = accounts[oldId] || { keyId: oldId, plan: 'free', active: true, validUntil: null };
    account.keyId = created.id;
    account.userId = user.id;
    accounts[created.id] = account;
    delete accounts[oldId];
    billing.store.write('accounts.json', accounts);
    const usage = billing.store.read('usage.json', {});
    if (usage._reservations) {
      for (const reservation of Object.values(usage._reservations)) {
        if (reservation && reservation.keyId === oldId && reservation.status === 'reserved') reservation.keyId = created.id;
      }
    }
    if (usage._balances && usage._balances[oldId]) {
      usage._balances[created.id] = usage._balances[oldId];
      delete usage._balances[oldId];
    }
    if (usage[oldId]) usage[created.id] = usage[oldId];
    delete usage[oldId];
    billing.store.write('usage.json', usage);
    const latestUsers = billing.store.read('online-users.json', {});
    if (!latestUsers[user.id]) throw new Error('Online account mapping disappeared during rotation');
    latestUsers[user.id].keyId = created.id;
    billing.store.write('online-users.json', latestUsers);
  });
  return created;
}

async function findApiKey(key) {
  const token = String(key || '');
  if (token.length < KEY_PREFIX.length + 16 || token.length > 512) return null;
  const keys = readKeys().keys;
  const idMatch = /^nb_(key_[a-f0-9]{12})_/.exec(token);
  const candidates = idMatch
    ? keys.filter(k => k.id === idMatch[1])
    : keys.filter(k => !k.disabled && k.salt && k.hash);
  for (const k of candidates) {
    if (k.disabled || !k.salt || !k.hash) continue;
    const actual = Buffer.from(await hashKey(token, k.salt), 'base64');
    const expected = Buffer.from(k.hash, 'base64');
    if (actual.length === expected.length && crypto.timingSafeEqual(actual, expected)) return k;
  }
  return null;
}

const security = createSecurity({ localKey: LOCAL_KEY, allowLocalAccess: ALLOW_LOCAL_ACCESS, billing, rateLimit, findApiKey, log, json });
const { isLocalDirect, applyCors, requireAuth, requireAdmin } = security;
const adminHandler = createAdminHandler({
  billing, rateLimit, requireAdmin, readBody, createApiKey, readKeys,
  readOwnerPrompt, writeOwnerPrompt, log, json, host: HOST, port: PORT,
  logFile: LOG_FILE, keysFile: KEYS_FILE, model: 'nous/welcome'
});

function currentKey(req) {
  return req.apiKey || null;
}

function redact(s) {
  return String(s || '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/g, 'Bearer ***')
    .replace(/("?(?:token|access_token|anonToken|apiKey|api_key)"?\s*:\s*)"[^"]*"/gi, '$1***')
    .replace(/([?&](?:token|key|api_key)=)[^&\s]+/gi, '$1***');
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      const error = Object.assign(new Error('Payload too large'), { code: 'PAYLOAD_TOO_LARGE' });
      req.on('error', () => {});
      req.resume();
      reject(error);
      return;
    }

    const chunks = [];
    let size = 0;
    let settled = false;
    req.on('data', chunk => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        settled = true;
        chunks.length = 0;
        req.pause();
        const error = Object.assign(new Error('Payload too large'), { code: 'PAYLOAD_TOO_LARGE' });
        reject(error);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', error => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

function readOwnerPrompt() {
  try { return fs.readFileSync(OWNER_PROMPT_FILE, 'utf8').trim(); } catch (e) { return ''; }
}

function writeOwnerPrompt(text) {
  const value = String(text == null ? '' : text).slice(0, 20000);
  const tmp = OWNER_PROMPT_FILE + '.tmp';
  fs.writeFileSync(tmp, value, 'utf8');
  fs.renameSync(tmp, OWNER_PROMPT_FILE);
}

function serveStaticFrom(dir, req, res, url, roots) {
  let rel;
  try { rel = decodeURIComponent(url.pathname); }
  catch (e) { return json(res, 400, { error: { message: 'Invalid URL', type: 'invalid_url' } }); }
  if (roots.indexOf(rel) >= 0 || rel === '/index.html') {
    rel = '/index.html';
  } else {
    for (const root of roots) {
      if (rel.indexOf(root + '/') === 0) { rel = rel.slice(root.length); break; }
    }
  }
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.resolve(dir, '.' + rel);
  if (!file.startsWith(dir + path.sep)) return json(res, 403, { error: { message: 'Forbidden' } });
  fs.readFile(file, (err, data) => {
    if (err) return json(res, 404, { error: { message: 'Not found' } });
    res.writeHead(200, {
      'content-type': LANDING_MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-cache'
    });
    if (req.method === 'HEAD') return res.end();
    res.end(data);
  });
}

function serveLanding(req, res, url) {
  return serveStaticFrom(LANDING_DIR, req, res, url, ['/', '/landing', '/index.html']);
}

function serveAdmin(req, res, url) {
  return serveStaticFrom(ADMIN_DIR, req, res, url, ['/admin', '/index.html']);
}

function json(res, status, obj) {
  const data = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  });
  res.end(data);
}

async function handleChat(req, res, reservationId) {
  let completed = false;
  try {
    completed = await runGatewayTask(async () => handleChatInner(req, res), GATEWAY_MAX_QUEUE_WAIT);
  } catch (e) {
    if (!res.headersSent) {
      const busy = e && e.code === 'QUEUE_TIMEOUT';
      json(res, busy ? 429 : 503, {
        error: {
          message: e && e.message ? e.message : 'Nous gateway busy',
          type: busy ? 'gateway_busy' : 'gateway_error'
        },
        retryAfter: busy ? 5 : undefined
      });
    } else {
      try { res.end(); } catch (e) {}
    }
  } finally {
    if (reservationId) {
      try {
        if (completed) {
          if (!billing.commitUsage(reservationId)) log('usage reservation commit failed: ' + reservationId);
        } else {
          billing.releaseUsage(reservationId);
        }
      } catch (e) {
        log('usage reservation finalization failed: ' + e.message);
      }
    }
  }
}

async function handleChatInner(req, res) {
  const started = Date.now();
  let raw;
  try { raw = await readBody(req, 1024 * 1024); }
  catch (e) {
    const tooLarge = e && e.code === 'PAYLOAD_TOO_LARGE';
    json(res, tooLarge ? 413 : 400, { error: { message: tooLarge ? 'Request body exceeds 1 MiB' : 'Could not read request body' } });
    return false;
  }
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch (e) {
    json(res, 400, { error: { message: 'Invalid JSON body' } });
    return false;
  }

  // Системный промт владельца подмешивается в каждый запрос, независимо от клиента.
  let outboundRaw = raw;
  const ownerPrompt = readOwnerPrompt();
  if (ownerPrompt && Array.isArray(body.messages) && body.messages.length) {
    const msgs = body.messages.slice();
    if (msgs[0] && msgs[0].role === 'system') {
      msgs[0] = Object.assign({}, msgs[0], { content: ownerPrompt + '\n\n' + String(msgs[0].content || '') });
    } else {
      msgs.unshift({ role: 'system', content: ownerPrompt });
    }
    outboundRaw = Buffer.from(JSON.stringify(Object.assign({}, body, { messages: msgs })), 'utf8');
  }

  const url = (nous.session && nous.session.baseUrl ? nous.session.baseUrl : DEFAULT_BASE).replace(/\/+$/, '') + '/chat/completions';
  const call = async (token) => fetchWithTimeout(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer ' + token,
      'user-agent': USER_AGENT
    },
    body: outboundRaw
  }, Number(billing.CONFIG.security && billing.CONFIG.security.upstreamTimeoutMs) || 120000);

  let token;
  try {
    token = await nous.ensureToken(false).catch(async (e) => {
      if (e && e.challenge) throw e;
      return nous.ensureToken(true);
    });
  } catch (e) {
    log('token error: ' + e.message);
    const out = { error: { message: e.message, type: 'nous_auth' } };
    if (e.challengeUrl) out.challengeUrl = e.challengeUrl;
    json(res, 502, out);
    return false;
  }

  let r;
  try {
    r = await withRetries(token, call);
  } catch (e) {
    log('chat failed: upstream HTTP ' + (e.status || 'network'));
    const out = {
      error: {
        message: 'Nous upstream request failed',
        type: e.status === 429 ? 'nous_rate_limited' : 'nous_error'
      }
    };
    if (e.retryAfter) out.retryAfter = e.retryAfter;
    if (e.alternates) out.alternates = e.alternates;
    if (e.status === 429) out.connectUrl = CONNECT_URL;
    json(res, e.status === 429 ? 429 : 502, out);
    return false;
  }

  if (r.status === 428) {
    const text = await r.text().catch(() => '');
    let j = {}; try { j = JSON.parse(text); } catch (e) {}
    const ch = (j.challenges || []).find(c => c && c.type === 'browser' && typeof c.url === 'string');
    if (ch) {
      nous.session.challengeUrl = ch.url;
      nous.session.status = 'needs challenge';
      await nous.saveSession();
      openChallengePage(ch.url, 'inference 428');
      log('Nous inference browser challenge required');
      json(res, 502, { error: { message: 'Nous browser challenge required', type: 'nous_challenge' }, challengeUrl: ch.url });
      return false;
    }
    log('inference HTTP 428 without a supported challenge');
    json(res, 502, { error: { message: 'Nous inference HTTP 428', type: 'nous_error' } });
    return false;
  }

  if (!r.ok) {
    await r.arrayBuffer().catch(() => null);
    log('inference HTTP ' + r.status);
    json(res, 502, { error: { message: 'Nous inference HTTP ' + r.status, type: 'nous_error' } });
    return false;
  }

  const ct = r.headers.get('content-type') || '';
  const stream = body.stream === true || ct.indexOf('text/event-stream') >= 0;
  if (stream && r.body) {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      'connection': 'keep-alive',
      'x-accel-buffering': 'no'
    });
    const reader = r.body.getReader();
    const completion = createCompletionTracker(ct);
    let streamCompleted = false;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) { streamCompleted = completion.isComplete(); break; }
        if (res.destroyed) break;
        completion.push(value);
        res.write(Buffer.from(value));
      }
    } catch (e) {
      log('stream error: ' + e.message);
    } finally {
      try { reader.releaseLock(); } catch (e) {}
      try { res.end(); } catch (e) {}
    }
    if (!streamCompleted) return false;
  } else {
    let text;
    try { text = await r.text(); }
    catch (e) {
      log('upstream response body error: ' + e.message);
      json(res, 502, { error: { message: 'Nous upstream response was interrupted', type: 'nous_error' } });
      return false;
    }
    if (res.destroyed) return false;
    res.writeHead(r.status, {
      'content-type': ct || 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    });
    res.end(text);
  }

  log('chat completed in ' + (Date.now() - started) + ' ms, stream=' + stream);
  return true;
}

const server = createHttpServer({
  HOST, PORT, applyCors, json, billing, rateLimit, readBody, createApiKey,
  log, requireAuth, currentKey, serveAdmin, adminHandler, isLocalDirect,
  serveStaticFrom, CONNECT_DIR, CONNECT_DATA_FILE, CABINET_DIR, onlineAuth, rotateOnlineUserKey, nous, handleChat,
  serveLanding, redact, localAccessEnabled: ALLOW_LOCAL_ACCESS
});
server.on('error', error => {
  log('server listen error: ' + error.message);
  process.exitCode = 1;
  shutdown(1);
});

if (REQUIRES_STRONG_ADMIN_TOKEN && String(process.env.BOSS_ADMIN_TOKEN || '').length < 32) {
  log('refusing public exposure: BOSS_ADMIN_TOKEN must contain at least 32 characters');
  try { billing.store.close(); } catch (e) {}
  process.exit(1);
}

server.listen(PORT, HOST, () => {
  log('Boss Nous gateway listening on http://' + HOST + ':' + PORT);
  log('session file: ' + SESSION_FILE);
  log('api keys: file=' + KEYS_FILE + ', count=' + readKeys().keys.length + ', register=POST /register');
  log('billing: plans=' + Object.keys(billing.getPlans()).join(',') + ', webhooks=/webhooks/yookassa,/webhooks/stripe');
  log('landing: http://' + HOST + ':' + PORT + '/');
  log('admin panel: http://' + HOST + ':' + PORT + '/admin');
  log('connect page: http://127.0.0.1:' + PORT + '/connect (local only)');
  log('owner prompt: ' + readOwnerPrompt().length + ' chars (edit via /admin/prompt)');
  log('rate-limit: serialized queue, max 429 attempts=' + MAX_429_ATTEMPTS + ', max wait=' + MAX_429_WAIT_SEC + 's');
  if (!IS_LOOPBACK_HOST) {
    log('WARNING: listening on all interfaces; use HTTPS reverse proxy and per-user API keys');
  }
  if (!nous.session) log('no session yet; anon profile will be created on first request');
});

let shuttingDown = false;
function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('shutting down');
  const forceTimer = setTimeout(() => {
    try { server.closeAllConnections(); } catch (e) {}
    try { billing.store.close(); } catch (e) {}
    process.exit(exitCode);
  }, 15000);
  forceTimer.unref();
  server.close(() => {
    clearTimeout(forceTimer);
    try { billing.store.backup(); } catch (e) { log('shutdown backup failed: ' + e.message); }
    try { billing.store.close(); } catch (e) {}
    process.exit(exitCode);
  });
  if (server.closeIdleConnections) server.closeIdleConnections();
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
