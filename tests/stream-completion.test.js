'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCompletionTracker } = require('../lib/stream-completion');

test('SSE is billable only after the [DONE] event, including split chunks', () => {
  const tracker = createCompletionTracker('text/event-stream; charset=utf-8');
  tracker.push(Buffer.from('data: {"choices":[]}\r\n\r\ndata: [DO'));
  assert.equal(tracker.isComplete(), false);
  tracker.push(Buffer.from('NE]\r\n\r\n'));
  assert.equal(tracker.isComplete(), true);
});

test('ordinary EOF markers inside JSON strings do not complete an SSE response', () => {
  const tracker = createCompletionTracker('text/event-stream');
  tracker.push(Buffer.from('data: {"text":"[DONE]"}\n\ndata:\n[DONE]\n\n'));
  assert.equal(tracker.isComplete(), false);
});

test('non-SSE successful responses complete at clean EOF', () => {
  const tracker = createCompletionTracker('application/json');
  tracker.push(Buffer.from('{"ok":true}'));
  assert.equal(tracker.isComplete(), true);
});
