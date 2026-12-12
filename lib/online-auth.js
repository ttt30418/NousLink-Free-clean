'use strict';

function createOnlineAuth({ fetchWithTimeout }) {
  function config() {
    const url = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const anonKey = String(process.env.SUPABASE_ANON_KEY || '').trim();
    return { enabled: !!(url && anonKey), url, anonKey };
  }

  async function verifyAccessToken(token) {
    const current = config();
    if (!current.enabled) {
      const error = new Error('Online authentication is not configured');
      error.code = 'AUTH_NOT_CONFIGURED';
      throw error;
    }
    const parsedUrl = new URL(current.url);
    const localDevelopment = ['localhost', '127.0.0.1', '::1'].includes(parsedUrl.hostname.toLowerCase());
    if (parsedUrl.protocol !== 'https:' && !(localDevelopment && parsedUrl.protocol === 'http:')) {
      const error = new Error('SUPABASE_URL must use HTTPS');
      error.code = 'AUTH_NOT_CONFIGURED';
      throw error;
    }
    let response;
    try {
      response = await fetchWithTimeout(current.url + '/auth/v1/user', {
        method: 'GET',
        headers: { apikey: current.anonKey, authorization: 'Bearer ' + String(token || '') }
      }, 10000);
    } catch (cause) {
      const error = new Error('Online authentication service is unavailable');
      error.code = 'AUTH_PROVIDER_UNAVAILABLE';
      throw error;
    }
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) {
      const error = new Error('Online authentication service rejected the user lookup');
      error.code = 'AUTH_PROVIDER_UNAVAILABLE';
      throw error;
    }
    const user = await response.json().catch(() => null);
    if (!user || typeof user.id !== 'string' || !user.id) return null;
    return { id: user.id, email: typeof user.email === 'string' ? user.email : '' };
  }

  return { config, verifyAccessToken };
}

module.exports = { createOnlineAuth };
