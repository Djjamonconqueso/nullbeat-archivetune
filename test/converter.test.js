const test = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const BASE = 'https://nullbeat.thevolecitor.qzz.io';
const KEY = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const encodeToken = payload => Buffer.from(payload, 'utf8').toString('base64url');

function extractArchive(archive, directory) {
  // .arch is a zip; use Python's standard library so the test has no npm deps.
  execFileSync('python3', ['-c', [
    'import sys, zipfile',
    'zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])',
  ].join('\n'), archive, directory]);
}

test('convert_nullbeat.py generates a personal package with the token, quality and atmos preset', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nullbeat-convert-test-'));
  try {
    const token = encodeToken(`${KEY}|||LOSSLESS|||atmos`);
    const output = path.join(tmp, 'personal.arch');
    const stdout = execFileSync('python3', [
      path.join(ROOT, 'convert_nullbeat.py'),
      `${BASE}/${token}/manifest.json`,
      '-o', output,
    ], {encoding: 'utf8'});
    assert.match(stdout, /Paquete personal/);
    assert.ok(fs.existsSync(output));

    const extracted = path.join(tmp, 'extracted');
    fs.mkdirSync(extracted);
    extractArchive(output, extracted);

    const manifest = JSON.parse(fs.readFileSync(path.join(extracted, 'manifest.json'), 'utf8'));
    assert.equal(manifest.module.defaultQuality, 'LOSSLESS');
    assert.equal(manifest.module.settings.torboxKey.required, false);
    assert.equal(manifest.module.settings.torboxKey.defaultValue, null);
    assert.equal(manifest.module.settings.atmos.defaultValue, true);
    assert.equal(manifest.module.id, 'com.nullbeat.archivetune');

    const source = fs.readFileSync(path.join(extracted, 'provider.js'), 'utf8');
    assert.ok(source.includes(`const PRESET_TOKEN = '${token}';`));
    assert.ok(!source.includes('PRESET_TOKEN = \'\';'));

    // Run the converted provider with an empty setting; the embedded token must be used.
    const provider = require(path.join(extracted, 'provider.js'));
    const originalFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async url => {
      calls.push(String(url));
      return {ok: true, status: 200, text: async () => JSON.stringify({tracks: [], albums: [], artists: []})};
    };
    try {
      const result = await provider.searchTracks('test', 1, {
        settings: {
          torboxKey: {value: ''},
          quality: {value: 'LOSSLESS'},
          atmos: {value: true},
        },
      });
      assert.deepEqual(result, []);
      assert.deepEqual(calls, [`${BASE}/${token}/search?q=test&limit=1&type=track`]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  } finally {
    fs.rmSync(tmp, {recursive: true, force: true});
  }
});

test('convert_nullbeat.py accepts a 8spine file and a raw TorBox UUID with overrides', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nullbeat-convert-test-'));
  try {
    const token = encodeToken(`${KEY}|||HIGH`);
    const spine = path.join(tmp, 'nullbeat.8spine.js');
    fs.writeFileSync(spine, `const _NB_ENC = '${token}';\nreturn {};\n`);
    const fromFile = path.join(tmp, 'from-file.arch');
    execFileSync('python3', [path.join(ROOT, 'convert_nullbeat.py'), spine, '-o', fromFile, '--atmos'], {encoding: 'utf8'});
    const dir = path.join(tmp, 'file');
    fs.mkdirSync(dir);
    extractArchive(fromFile, dir);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.module.defaultQuality, 'HIGH');
    assert.equal(manifest.module.settings.atmos.defaultValue, true);
    assert.ok(fs.readFileSync(path.join(dir, 'provider.js'), 'utf8')
      .includes(`const PRESET_TOKEN = '${encodeToken(`${KEY}|||HIGH|||atmos`)}';`));

    const fromUuid = path.join(tmp, 'from-uuid.arch');
    execFileSync('python3', [path.join(ROOT, 'convert_nullbeat.py'), KEY, '-o', fromUuid, '-q', 'HIRES'], {encoding: 'utf8'});
    const dir2 = path.join(tmp, 'uuid');
    fs.mkdirSync(dir2);
    extractArchive(fromUuid, dir2);
    const manifest2 = JSON.parse(fs.readFileSync(path.join(dir2, 'manifest.json'), 'utf8'));
    assert.equal(manifest2.module.defaultQuality, 'HIRES');
    assert.equal(manifest2.module.settings.atmos.defaultValue, false);
    assert.ok(fs.readFileSync(path.join(dir2, 'provider.js'), 'utf8')
      .includes(`const PRESET_TOKEN = '${encodeToken(`${KEY}|||HIRES`)}';`));
  } finally {
    fs.rmSync(tmp, {recursive: true, force: true});
  }
});

test('convert_nullbeat.py rejects sources without a valid token', () => {
  assert.throws(() => execFileSync('python3', [
    path.join(ROOT, 'convert_nullbeat.py'),
    'https://nullbeat.thevolecitor.qzz.io/not-a-token/manifest.json',
  ], {encoding: 'utf8', stdio: 'pipe'}), /no contiene un token/);
});
