'use strict';

const fs = require('node:fs');

const PORTAL = 'https://portal.nousresearch.com';
const DEFAULT_BASE = 'https://welcome-api.nousresearch.com/v1';
const USER_AGENT = 'hermes-agent/3.5.6 (cli; android; arm64)';
const CLIENT = {
  name: 'boss-desktop',
  version: '1.0.0',
  surface: 'desktop',
  platform: process.platform,
  capabilities: ['browser-v1']
};

function createNousClient({ sessionFile, log, fetchWithTimeout, openChallengeUrl }) {
  let session = readSession();

  function readSession() {
    try {
      const parsed = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (error) { return null; }
  }

  async function saveSession() {
    fs.mkdirSync(require('node:path').dirname(sessionFile), { recursive: true, mode: 0o700 });
    const temporary = sessionFile + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(session, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, sessionFile);
  }

  function challengeError() {
    const error = new Error('Nous browser challenge required');
    error.challenge = true;
    error.challengeUrl = session && session.challengeUrl ? session.challengeUrl : '';
    return error;
  }

  async function ensureToken(force) {
    if (!force && session && session.accessToken && Number(session.expiresAt) > Date.now() + 60000) {
      return session.accessToken;
    }
    if (!session || !session.anonToken) {
      log('creating anonymous Nous profile');
      const response = await fetchWithTimeout(PORTAL + '/api/anonymous/create', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': USER_AGENT },
        body: '{}'
      }, 20000);
      if (!response.ok) throw new Error('Nous: cannot create anonymous profile (HTTP ' + response.status + ')');
      const body = await response.json().catch(() => ({}));
      if (!body.token || String(body.token).indexOf('anon_') !== 0) {
        throw new Error('Nous: anonymous service did not return an anon token');
      }
      session = session || {};
      session.anonToken = body.token;
      session.status = 'profile created';
      await saveSession();
    }

    log('exchanging anonymous token for inference token');
    const requestBody = JSON.stringify({ token: session.anonToken, client: CLIENT, purpose: 'inference' });
    const response = await fetchWithTimeout(PORTAL + '/api/anonymous/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': USER_AGENT },
      body: requestBody
    }, 20000);

    if (response.status === 428) {
      const body = await response.json().catch(() => ({}));
      const challenge = (body.challenges || []).find(item =>
        item && item.type === 'browser' && typeof item.url === 'string' && item.url.indexOf(PORTAL) === 0
      );
      if (challenge) {
        session.challengeUrl = challenge.url;
        session.status = 'needs challenge';
        await saveSession();
        if (typeof openChallengeUrl === 'function') {
          openChallengeUrl(challenge.url, 'anonymous token 428');
        }
        log('Nous browser challenge required');
        throw challengeError();
      }
      throw new Error('Nous: this service requires an account login');
    }
    if (!response.ok) throw new Error('Nous: token exchange failed (HTTP ' + response.status + ')');

    const body = await response.json().catch(() => ({}));
    if (!body.access_token) throw new Error('Nous: token response did not contain access_token');
    session.accessToken = body.access_token;
    session.baseUrl = body.inference_base_url || DEFAULT_BASE;
    session.expiresAt = Date.now() + Math.max(60, Number(body.expires_in) || 600) * 1000 - 30000;
    session.challengeUrl = '';
    session.status = 'ready';
    await saveSession();
    log('Nous inference token refreshed; expires_in=' + (body.expires_in || '?'));
    return session.accessToken;
  }

  return {
    ensureToken,
    saveSession,
    readSession,
    get session() { return session; },
    set session(value) { session = value; },
    DEFAULT_BASE,
    USER_AGENT
  };
}

module.exports = { createNousClient, DEFAULT_BASE, USER_AGENT };
