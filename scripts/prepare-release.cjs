const fs = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');

const dir = path.join(__dirname, '..');
const entryPath = path.join(dir, 'index.html');
const workerPath = path.join(dir, 'sw.js');
let root = fs.readFileSync(entryPath, 'utf8');
let worker = fs.readFileSync(workerPath, 'utf8');
const version = worker.match(/^const VERSION = '([\w.-]+)';/m)?.[1];
if (!version) throw new Error('Define VERSION in sw.js.');

const digests = {};
root = root.replace(/(<(?:script|link)\b[^>]*\b(?:src|href)=")((?:js|css)\/[^"?]+)\?v=[^"]+"(?: integrity="[^"]+")?/g,
    (_, tag, asset) => {
        const sha = 'sha256-' + createHash('sha256').update(fs.readFileSync(path.join(dir, asset))).digest('base64');
        digests['/' + asset] = sha;
        return tag + asset + '?v=' + version + '" integrity="' + sha + '"';
    });
if (Object.keys(digests).length === 0) throw new Error('No versioned assets in index.html.');
root = root.replace(/(<meta name="app-release" content=")[^"]+"/, '$1' + version + '"');
worker = worker.replace(/const assetIntegrity = \{[\s\S]*?\n\};/, 'const assetIntegrity = ' + JSON.stringify(digests, null, 4) + ';');
fs.writeFileSync(entryPath, root);
fs.writeFileSync(workerPath, worker);
