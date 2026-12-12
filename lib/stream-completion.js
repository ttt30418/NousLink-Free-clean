'use strict';

function createCompletionTracker(contentType) {
  const isEventStream = /^text\/event-stream(?:\s*;|$)/i.test(String(contentType || '').trim());
  let tail = '';
  let done = false;

  return {
    push(chunk) {
      if (!isEventStream || done) return;
      const text = tail + Buffer.from(chunk).toString('utf8');
      if (/(?:^|\r?\n)data:[ \t]*\[DONE\][ \t]*(?:\r?\n|$)/.test(text)) done = true;
      tail = text.slice(-256);
    },
    isComplete() {
      return !isEventStream || done;
    }
  };
}

module.exports = { createCompletionTracker };
