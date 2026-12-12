'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createBrowserOpener } = require('../lib/browser-opener');

function setup(overrides = {}) {
  const calls = [];
  const logs = [];
  let clock = 1000;
  const execFile = (file, args, options, callback) => {
    calls.push({ file, args, options });
    if (typeof callback === 'function') callback(null);
  };
  const opener = createBrowserOpener(Object.assign({
    log: message => logs.push(message),
    execFile,
    env: {},
    platform: 'win32',
    now: () => clock
  }, overrides));
  return { opener, calls, logs, advance: ms => { clock += ms; } };
}

const CHALLENGE = 'https://portal.nousresearch.com/challenge?code=SECRET_CODE_123';

test('browser challenge opens the exact session URL on Windows without leaking the code to logs', () => {
  const { opener, calls, logs } = setup();
  assert.equal(opener.openChallenge(CHALLENGE, 'anonymous token 428'), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].file, 'cmd');
  assert.equal(calls[0].options.windowsVerbatimArguments, true);
  assert.match(calls[0].args[3], /^start "" "https:\/\/portal\.nousresearch\.com\/challenge\?code=SECRET_CODE_123"$/);
  const text = logs.join('\n');
  assert.ok(!text.includes('SECRET_CODE_123'));
  assert.match(text, /opening browser for anonymous token 428: https:\/\/portal\.nousresearch\.com\/challenge/);
});

test('the same challenge is not reopened repeatedly, but a new code and a stale one are opened', () => {
  const { opener, calls, advance } = setup();
  assert.equal(opener.openChallenge(CHALLENGE, 'first'), true);
  assert.equal(opener.openChallenge(CHALLENGE, 'duplicate'), false);
  assert.equal(calls.length, 1);

  const other = 'https://portal.nousresearch.com/challenge?code=NEW_CODE';
  assert.equal(opener.openChallenge(other, 'new code'), true);
  assert.equal(calls.length, 2);
  assert.match(calls[1].args[3], /NEW_CODE/);

  advance(60001);
  assert.equal(opener.openChallenge(other, 'still not verified'), true);
  assert.equal(calls.length, 3);
});

test('invalid URLs and an explicit opt-out never launch a browser', () => {
  const open = setup();
  assert.equal(open.opener.openChallenge('', 'empty'), false);
  assert.equal(open.opener.openChallenge('javascript:alert(1)', 'bad protocol'), false);
  assert.equal(open.opener.openChallenge('not-a-url', 'bad url'), false);
  assert.equal(open.calls.length, 0);

  const disabled = setup({ env: { BOSS_NO_BROWSER: '1' } });
  assert.equal(disabled.opener.openChallenge(CHALLENGE, 'opted out'), false);
  assert.equal(disabled.calls.length, 0);
});

test('macOS and Linux use their native openers; the generic 429 page is throttled', () => {
  const mac = setup({ platform: 'darwin' });
  assert.equal(mac.opener.openChallenge(CHALLENGE, 'mac'), true);
  assert.equal(mac.calls[0].file, 'open');
  assert.equal(mac.calls[0].args[0], CHALLENGE);

  const linux = setup({ platform: 'linux' });
  assert.equal(linux.opener.openChallenge(CHALLENGE, 'linux'), true);
  assert.equal(linux.calls[0].file, 'xdg-open');
  assert.equal(linux.calls[0].args[0], CHALLENGE);

  const generic = setup();
  const portal = 'https://portal.nousresearch.com';
  assert.equal(generic.opener.openThrottled(portal, '429 exhausted'), true);
  assert.equal(generic.opener.openThrottled(portal, '429 again'), false);
  assert.equal(generic.calls.length, 1);
  generic.advance(60001);
  assert.equal(generic.opener.openThrottled(portal, '429 later'), true);
  assert.equal(generic.calls.length, 2);
});
