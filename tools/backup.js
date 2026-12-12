'use strict';

const store = require('../lib/store');
try {
  const filename = store.backup();
  console.log('Backup created and verified: ' + filename);
} catch (error) {
  console.error('Backup failed: ' + error.message);
  process.exitCode = 1;
} finally {
  store.close();
}
