'use strict';

const crypto = require('crypto');
const net = require('net');
const store = require('./store');

const HOUR_MS = 60 * 60 * 1000;
const registrationFile = 'registration-events.json';
const memoryBuckets = new Map();

function normalizedAddress(value) {
  let address = String(value || '').trim();
  if (address.startsWith('::ffff:')) address = address.slice(7);
  return net.isIP(address) ? address : '';
}

function clientAddress(req, trustCloudflareHeader) {
  const remote = normalizedAddress(req.socket && req.socket.remoteAddress);
  // Trust the header only when both the app setting and the launch environment
  // opt in. This keeps a copied config from silently enabling spoofable IPs.
  if (trustCloudflareHeader && process.env.BOSS_TRUST_CLOUDFLARE_IP === '1' &&
      (remote === '127.0.0.1' || remote === '::1')) {
    const forwarded = normalizedAddress(req.headers['cf-connecting-ip']);
    if (forwarded) return forwarded;
  }
  return remote || 'unknown';
}

function takeMemoryLimit(bucketName, key, max, windowMs, now = Date.now()) {
  const id = bucketName + ':' + key;
  let bucket = memoryBuckets.get(id);
  if (!bucket || now - bucket.startedAt >= windowMs) {
    bucket = { startedAt: now, count: 0 };
    memoryBuckets.set(id, bucket);
  }
  if (bucket.count >= max) return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((bucket.startedAt + windowMs - now) / 1000)) };
  bucket.count++;
  if (memoryBuckets.size > 10000) {
    for (const [bucketId, item] of memoryBuckets) {
      if (now - item.startedAt > windowMs) memoryBuckets.delete(bucketId);
    }
  }
  return { allowed: true, remaining: max - bucket.count };
}

function clearMemoryLimit(bucketName, key) {
  memoryBuckets.delete(bucketName + ':' + key);
}

function takeRegistrationSlot(req, config = {}, now = Date.now()) {
  const registration = config.registration || {};
  if (registration.enabled === false) return { allowed: false, reason: 'registration_disabled' };
  if (registration.emailVerification === true) return { allowed: false, reason: 'email_verification_unavailable' };

  const max = Number.isInteger(Number(registration.maxPerIpPerHour))
    ? Number(registration.maxPerIpPerHour) : 5;
  if (max <= 0) return { allowed: false, reason: 'registration_limit' };

  const address = clientAddress(req, registration.trustCloudflareIpHeader === true);
  const hash = crypto.createHash('sha256').update(address).digest('hex');
  return store.transaction(() => {
  const all = store.read(registrationFile, {});
  const recent = (Array.isArray(all[hash]) ? all[hash] : [])
    .filter(timestamp => Number.isFinite(timestamp) && now - timestamp < HOUR_MS);
  if (recent.length >= max) {
    all[hash] = recent;
    store.write(registrationFile, all);
    return { allowed: false, reason: 'registration_rate_limited', retryAfterSec: Math.max(1, Math.ceil((recent[0] + HOUR_MS - now) / 1000)) };
  }

  recent.push(now);
  all[hash] = recent;
  for (const id of Object.keys(all)) {
    if (!Array.isArray(all[id]) || all[id].every(timestamp => now - timestamp >= HOUR_MS)) delete all[id];
  }
  store.write(registrationFile, all);
  return { allowed: true, remaining: max - recent.length };
  });
}

module.exports = { clientAddress, takeMemoryLimit, clearMemoryLimit, takeRegistrationSlot };
