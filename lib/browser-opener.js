'use strict';

/* Открывает браузер для браузерной проверки Nous/Cloudflare.
 * Вынесено в отдельный модуль, чтобы поведение можно было проверять тестами. */

const CHALLENGE_REOPEN_MS = 60 * 1000;
const GENERIC_REOPEN_MS = 60 * 1000;

function createBrowserOpener({ log, execFile, env = process.env, platform = process.platform, now = () => Date.now() }) {
  let lastChallenge = null;
  let lastGenericOpen = 0;

  function say(message) {
    if (typeof log === 'function') log(message);
  }

  function openUrl(url, reason) {
    if (String(env.BOSS_NO_BROWSER || '') === '1') {
      say('browser auto-open disabled by BOSS_NO_BROWSER=1 (' + reason + ')');
      return false;
    }

    let parsed;
    try { parsed = new URL(String(url || '')); } catch (error) { parsed = null; }
    if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
      say('cannot open browser: invalid URL for ' + reason);
      return false;
    }

    // В лог пишем только origin/path: код проверки — чувствительное значение.
    say('opening browser for ' + reason + ': ' + parsed.origin + parsed.pathname);
    const href = parsed.href;
    try {
      if (platform === 'win32') {
        // windowsVerbatimArguments: cmd получает готовую строку, кавычки защищают
        // URL от разбора служебных символов (&, ?, =) как команд cmd.
        execFile('cmd', ['/d', '/s', '/c', 'start "" "' + href + '"'],
          { windowsVerbatimArguments: true }, onOpened);
      } else if (platform === 'darwin') {
        execFile('open', [href], {}, onOpened);
      } else {
        execFile('xdg-open', [href], {}, onOpened);
      }
      return true;
    } catch (error) {
      say('failed to open browser: ' + error.message);
      return false;
    }

    function onOpened(error) {
      if (error) say('failed to open browser: ' + error.message);
    }
  }

  // Проверка Nous: открываем каждый новый challengeUrl и повторяем спустя минуту,
  // если она всё ещё не пройдена. Один и тот же код не открываем повторно подряд.
  function openChallenge(url, reason) {
    const value = String(url || '').trim();
    if (!value) {
      say('browser challenge URL is empty; cannot open browser');
      return false;
    }
    const at = now();
    if (lastChallenge && lastChallenge.url === value && at - lastChallenge.at < CHALLENGE_REOPEN_MS) return false;
    const opened = openUrl(value, reason);
    lastChallenge = opened ? { url: value, at } : null;
    return opened;
  }

  // Общая страница Nous Portal при исчерпании лимита 429.
  function openThrottled(url, reason) {
    const at = now();
    if (lastGenericOpen && at - lastGenericOpen < GENERIC_REOPEN_MS) return false;
    if (!openUrl(url, reason)) return false;
    lastGenericOpen = at;
    return true;
  }

  return { openUrl, openChallenge, openThrottled };
}

module.exports = { createBrowserOpener };
