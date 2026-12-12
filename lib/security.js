'use strict';

function createSecurity({ localKey, allowLocalAccess = false, billing, rateLimit, findApiKey, log, json }) {
  const authFailures = new Map();

  function isLoopback(req) {
    const address = String((req.socket && req.socket.remoteAddress) || '');
    return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
  }

  function isLocalDirect(req) {
    return allowLocalAccess && isLoopback(req) &&
      !req.headers['x-forwarded-for'] && !req.headers['x-real-ip'] && !req.headers['cf-connecting-ip'];
  }

  function applyCors(req, res) {
    const origin = String(req.headers.origin || '');
    if (!origin) return true;
    let parsed;
    try { parsed = new URL(origin); } catch (error) { return false; }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const config = billing.CONFIG.security || {};
    const configuredOrigins = Array.isArray(config.allowedOrigins) ? config.allowedOrigins : [];
    const allowedHosts = Array.isArray(config.allowedHosts) ? config.allowedHosts : [];
    const host = String(req.headers.host || '').toLowerCase();
    const loopbackOrigin = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname.toLowerCase());
    const configuredHost = allowedHosts.some(value => {
      try {
        const candidate = String(value);
        const url = new URL(candidate.includes('://') ? candidate : 'http://' + candidate);
        return url.host.toLowerCase() === parsed.host.toLowerCase();
      } catch (error) { return false; }
    });
    const sameHost = parsed.host.toLowerCase() === host && (loopbackOrigin || configuredHost);
    const explicitlyAllowed = configuredOrigins.some(value => {
      try { return new URL(String(value)).origin === parsed.origin; } catch (error) { return false; }
    });
    if (!sameHost && !explicitlyAllowed) return false;
    res.setHeader('access-control-allow-origin', parsed.origin);
    res.setHeader('vary', 'Origin');
    return true;
  }

  function authFailureState(ip, now = Date.now()) {
    let state = authFailures.get(ip);
    if (!state || now - state.startedAt >= 15 * 60 * 1000) {
      state = { startedAt: now, count: 0 };
      authFailures.set(ip, state);
    }
    if (authFailures.size > 10000) {
      for (const [address, entry] of authFailures) {
        if (now - entry.startedAt >= 15 * 60 * 1000) authFailures.delete(address);
      }
    }
    return state;
  }

  async function authorize(req) {
    const match = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ''));
    if (!match) return false;
    const token = match[1].trim();
    if (token === localKey && isLocalDirect(req)) {
      req.apiKey = null;
      return true;
    }
    const record = await findApiKey(token);
    if (!record) return false;
    req.apiKey = record;
    return true;
  }

  function takeAuthAttempt(req, res) {
    const ip = rateLimit.clientAddress(req, billing.CONFIG.registration && billing.CONFIG.registration.trustCloudflareIpHeader);
    const config = billing.CONFIG.security || {};
    const limit = rateLimit.takeMemoryLimit('auth', ip, Number(config.authChecksPerIpPerMinute) || 120, 60 * 1000);
    if (!limit.allowed) {
      res.setHeader('retry-after', String(limit.retryAfterSec));
      json(res, 429, { error: { message: 'Too many authentication attempts from this IP', type: 'rate_limit_exceeded' } });
      return null;
    }
    const state = authFailureState(ip);
    const maximum = Number(config.authFailuresPerIpPer15Min) || 20;
    if (state.count >= maximum) {
      res.setHeader('retry-after', String(Math.max(1, Math.ceil((state.startedAt + 15 * 60 * 1000 - Date.now()) / 1000))));
      json(res, 429, { error: { message: 'Слишком много неудачных попыток авторизации', type: 'rate_limit_exceeded' } });
      return null;
    }
    return { ip, state };
  }

  async function requireAuth(req, res) {
    const attempt = takeAuthAttempt(req, res);
    if (!attempt) return false;
    try {
      if (await authorize(req)) {
        authFailures.delete(attempt.ip);
        return true;
      }
    } catch (error) { log('api key verification error: ' + error.message); }
    attempt.state.count++;
    json(res, 401, { error: { message: 'Нужен API-ключ NousLink. Зарегистрируйтесь и создайте ключ в личном кабинете /cabinet.', type: 'invalid_api_key' } });
    return false;
  }

  function constantTimeEqual(left, right) {
    const a = Buffer.from(String(left || ''), 'utf8');
    const b = Buffer.from(String(right || ''), 'utf8');
    return a.length === b.length && a.length > 0 && require('node:crypto').timingSafeEqual(a, b);
  }

  function requireAdmin(req, res) {
    const token = process.env.BOSS_ADMIN_TOKEN;
    if (!token) {
      json(res, 403, { error: { message: 'Админ-API выключен: задайте BOSS_ADMIN_TOKEN', type: 'admin_disabled' } });
      return false;
    }
    const attempt = takeAuthAttempt(req, res);
    if (!attempt) return false;
    const match = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ''));
    if (match && constantTimeEqual(match[1].trim(), token)) {
      authFailures.delete(attempt.ip);
      return true;
    }
    attempt.state.count++;
    json(res, 401, { error: { message: 'Неверный админ-токен', type: 'invalid_admin_token' } });
    return false;
  }

  return { isLoopback, isLocalDirect, applyCors, requireAuth, requireAdmin };
}

module.exports = { createSecurity };
