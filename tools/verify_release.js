'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'release-manifest.json'), 'utf8'));
const prohibited = /(^|\/)(?:\.env(?:\..*)?|[^/]*\.local\.bat|env\.local\.bat|api-keys\.json|accounts\.json|usage\.json|payments\.json|registration-events\.json|webhook-events\.json|nous-session\.json|connect-key\.json|connect-data\.json|connect-details\.html|owner-prompt\.txt|logs|backups)(?:\/|$)|\.(?:sqlite(?:-wal|-shm)?|sqlite3|db)$/i;
const files = new Set();

function addFile(relative) {
  const normalized = relative.replace(/\\/g, '/');
  if (path.isAbsolute(relative) || normalized.split('/').includes('..')) throw new Error('Invalid release path: ' + relative);
  if (prohibited.test(normalized)) throw new Error('Sensitive path in release manifest: ' + normalized);
  const absolute = path.join(root, relative);
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) throw new Error('Missing release file: ' + normalized);
  files.add(normalized);
}

function addDirectory(relative) {
  const absolute = path.join(root, relative);
  if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..') || !fs.existsSync(absolute) || !fs.statSync(absolute).isDirectory()) {
    throw new Error('Invalid or missing release directory: ' + relative);
  }
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
    const child = path.join(relative, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Release directories may not contain symbolic links: ' + child);
    if (entry.isDirectory()) addDirectory(child);
    else if (entry.isFile()) addFile(child);
  }
}

for (const filename of manifest.files || []) addFile(filename);
for (const directory of manifest.directories || []) addDirectory(directory);

const findings = [...files].filter(filename => prohibited.test(filename));
if (findings.length) {
  console.error('Refusing release: runtime or secret files found:');
  for (const filename of findings) console.error('  ' + filename);
  process.exit(1);
}
console.log('Release manifest passed (' + files.size + ' files checked).');
