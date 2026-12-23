const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('registry.json checksum and paths match the published package', () => {
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'registry.json'), 'utf8'));
  assert.ok(Array.isArray(registry.modules) && registry.modules.length === 1);
  const entry = registry.modules[0];
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'extension/nullbeat/manifest.json'), 'utf8'));
  assert.equal(entry.id, manifest.module.id);
  assert.equal(entry.version, manifest.module.version);
  assert.equal(entry.type, 'MODULE');
  assert.ok(entry.download.endsWith('/dist/nullbeat.arch'));
  assert.equal(entry.download, entry.download_url);

  const packageBytes = fs.readFileSync(path.join(ROOT, 'dist/nullbeat.arch'));
  assert.equal(createHash('sha256').update(packageBytes).digest('hex'), entry.sha256);
  assert.equal(entry.icon_url, 'https://raw.githubusercontent.com/Djjamonconqueso/nullbeat-archivetune/main/extension/nullbeat/icon.png');
});
