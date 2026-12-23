const test = require('node:test');
const assert = require('node:assert/strict');
const provider = require('../extension/nullbeat/provider.js');

const BASE = 'https://nullbeat.thevolecitor.qzz.io';
const KEY = '11111111-2222-4333-8444-555555555555';
const encodeToken = payload => Buffer.from(payload, 'utf8').toString('base64url');

function context({torboxKey = KEY, quality = 'MAX', atmos = false} = {}) {
  return {
    settings: {
      torboxKey: {value: torboxKey},
      quality: {value: quality},
      atmos: {value: atmos},
    },
  };
}

async function withFetch(handler, run) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    const reply = await handler(String(url), init);
    const status = reply.status ?? 200;
    const body = typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body);
    return {ok: status >= 200 && status < 300, status, text: async () => body};
  };
  try {
    return await run(calls);
  } finally {
    globalThis.fetch = original;
  }
}

test('searchTracks builds the NullBeat token/URL and maps tracks', async () => {
  await withFetch(() => ({body: {
    tracks: [
      {id: 123, title: 'See You Again', artist: 'Tyler, The Creator', album: 'Flower Boy', duration: 245, isrc: 'USQZ12345678', artworkURL: 'https://img.example/a.jpg'},
      {id: 124, title: 'Unknown', artist: 'Unknown', duration: 30},
      {id: 125, title: 'Blank Artist', artist: '   ', duration: 30},
      {id: 126, title: 'No Duration', artist: 'Someone', duration: 0},
    ],
  }}), async calls => {
    const result = await provider.searchTracks('  tyler, the creator ', 3, context({quality: 'HIRES', atmos: true}));
    assert.deepEqual(calls, [
      `${BASE}/${encodeToken(`${KEY}|||HIRES|||atmos`)}/search?q=${encodeURIComponent('tyler, the creator')}&limit=3&type=track`,
    ]);
    assert.deepEqual(result, [
      {id: '123', title: 'See You Again', artists: ['Tyler, The Creator'], album: 'Flower Boy', duration: 245, isrc: 'USQZ12345678'},
      {id: '126', title: 'No Duration', artists: ['Someone']},
    ]);
  });
});

test('searchTracks accepts pasted manifest and 8spine links, using module settings for quality and atmos', async () => {
  const manifestLink = `${BASE}/${encodeToken(`${KEY}|||LOSSLESS|||atmos`)}/manifest.json`;
  const spineLink = `${BASE}/${encodeToken(`${KEY}|||HIGH`)}/nullbeat.8spine.js`;
  await withFetch(() => ({body: {tracks: []}}), async calls => {
    await provider.searchTracks('a', 1, context({torboxKey: manifestLink, quality: 'MAX', atmos: false}));
    await provider.searchTracks('b', 1, context({torboxKey: spineLink, quality: 'LOSSLESS', atmos: true}));
    assert.deepEqual(calls, [
      `${BASE}/${encodeToken(`${KEY}|||MAX`)}/search?q=a&limit=1&type=track`,
      `${BASE}/${encodeToken(`${KEY}|||LOSSLESS|||atmos`)}/search?q=b&limit=1&type=track`,
    ]);
  });
});

test('missing or invalid credentials fail as configuration errors without network', async () => {
  await withFetch(() => { throw new Error('fetch should not be called'); }, async calls => {
    await assert.rejects(
      provider.searchTracks('x', 5, context({torboxKey: ''})),
      error => error.code === 'VERIFY_REQUIRED' && /not configured/i.test(error.message),
    );
    await assert.rejects(
      provider.searchTracks('x', 5, context({torboxKey: 'not-a-torbox-key'})),
      error => error.code === 'VERIFY_REQUIRED' && /UUID|manifest\/8spine/i.test(error.message),
    );
    await assert.rejects(
      provider.searchTracks('x', 5, context({torboxKey: 'https://nullbeat.thevolecitor.qzz.io/not-a-token/manifest.json'})),
      error => error.code === 'VERIFY_REQUIRED',
    );
    assert.deepEqual(calls, []);
  });
});

test('empty queries return no tracks without calling NullBeat', async () => {
  await withFetch(() => { throw new Error('fetch should not be called'); }, async calls => {
    assert.deepEqual(await provider.searchTracks('   ', 10, context()), []);
    assert.deepEqual(calls, []);
  });
});

test('searchTracks rejects malformed search payloads', async () => {
  await withFetch(() => ({body: {tracks: 'nope'}}), async () => {
    await assert.rejects(provider.searchTracks('x', 5, context()), /invalid search response/);
  });
});

test('getTrackStreamUrl resolves CD-quality FLAC with metadata', async () => {
  await withFetch(() => ({body: {
    url: 'https://cdn.example/track-999.flac',
    format: 'flac',
    quality: '16bit/44.1khz',
    codec: 'flac',
    container: 'flac',
    sampleRate: 44100,
    bitDepth: 16,
    isrc: 'GBARL9300135',
  }}), async calls => {
    const stream = await provider.getTrackStreamUrl('999', 'HIRES', context({quality: 'LOSSLESS'}));
    assert.deepEqual(calls, [
      `${BASE}/${encodeToken(`${KEY}|||HIRES`)}/stream/999?quality=HIRES&atmos=false`,
    ]);
    assert.equal(stream.url, 'https://cdn.example/track-999.flac');
    assert.equal(stream.mimeType, 'audio/flac');
    assert.equal(stream.codecs, 'flac');
    assert.equal(stream.bitrate, 0);
    assert.equal(stream.sampleRate, 44100);
    assert.equal(stream.variant, 'nullbeat-16bit-44-1khz-flac');
    assert.equal(stream.provider, 'NullBeat');
    assert.equal(stream.expiresAtMs, undefined);
    assert.deepEqual(stream.track, {
      sourceId: '999',
      id: '999',
      audioQuality: '16bit/44.1khz',
      format: 'flac',
      codec: 'flac',
      isrc: 'GBARL9300135',
    });
  });
});

test('getTrackStreamUrl falls back to configured quality when the runtime passes no quality', async () => {
  await withFetch(() => ({body: {url: 'https://cdn.example/a.flac', format: 'flac', quality: 'Hi-Res', codec: 'flac'}}), async calls => {
    const stream = await provider.getTrackStreamUrl('42', undefined, context({quality: 'LOSSLESS'}));
    assert.deepEqual(calls, [
      `${BASE}/${encodeToken(`${KEY}|||LOSSLESS`)}/stream/42?quality=LOSSLESS&atmos=false`,
    ]);
    assert.equal(stream.mimeType, 'audio/flac');
    assert.equal(stream.codecs, 'flac');
    assert.equal(stream.variant, 'nullbeat-hi-res-flac');
  });
});

test('AAC streams map to MP4 and use the returned label for bitrate', async () => {
  await withFetch(url => {
    if (url.includes('track-a')) {
      return {body: {url: 'https://cdn.example/a.m4a', format: 'm4a', quality: '320kbps', codec: 'aac', container: 'fmp4'}};
    }
    // Requested HIGH (320) but NullBeat fell back to 96 kbps.
    return {body: {url: 'https://cdn.example/b.m4a', format: 'm4a', quality: '96kbps', codec: 'aac', container: 'fmp4'}};
  }, async () => {
    const high = await provider.getTrackStreamUrl('track-a', 'HIGH', context());
    assert.equal(high.mimeType, 'audio/mp4');
    assert.equal(high.codecs, 'mp4a.40.2');
    assert.equal(high.bitrate, 320000);
    assert.equal(high.variant, 'nullbeat-320kbps-aac');
    assert.equal(high.track.format, 'm4a');

    const fallback = await provider.getTrackStreamUrl('track-b', 'HIGH', context());
    assert.equal(fallback.bitrate, 96000);
    assert.equal(fallback.variant, 'nullbeat-96kbps-aac');
  });
});

test('Dolby Atmos streams use the atmos token and E-AC-3 mapping', async () => {
  await withFetch(() => ({body: {
    url: 'https://cdn.example/atmos.m4a',
    format: 'm4a',
    quality: 'Dolby Atmos',
    codec: 'eac3_joc',
    container: 'fmp4',
    sampleRate: 48000,
  }}), async calls => {
    const stream = await provider.getTrackStreamUrl('777', 'MAX', context({quality: 'MAX', atmos: true}));
    assert.deepEqual(calls, [
      `${BASE}/${encodeToken(`${KEY}|||MAX|||atmos`)}/stream/777?quality=MAX&atmos=true`,
    ]);
    assert.equal(stream.mimeType, 'audio/mp4');
    assert.equal(stream.codecs, 'ec-3');
    assert.equal(stream.bitrate, 0);
    assert.equal(stream.sampleRate, 48000);
    assert.equal(stream.variant, 'nullbeat-dolby-atmos-eac3-joc');
  });
});

test('getTrackStreamUrl maps HTTP errors to actionable module errors', async () => {
  await withFetch(() => ({status: 401, body: {
    error: 'Invalid Torbox API Key',
    notice: {level: 'error', title: 'Invalid API Key', message: 'Your TorBox API key is invalid.'},
  }}), async () => {
    await assert.rejects(
      provider.getTrackStreamUrl('1', 'MAX', context()),
      error => error.code === 'VERIFY_REQUIRED' && error.message === 'NullBeat: Your TorBox API key is invalid.',
    );
  });

  await withFetch(() => ({status: 429, body: {
    error: 'Anti-Abuse limit exceeded.',
    notice: {title: 'Rate Limited', message: 'Too many rapid requests for this track. Please wait a minute.'},
  }}), async () => {
    await assert.rejects(
      provider.getTrackStreamUrl('1', 'MAX', context()),
      error => error.code === undefined && /Too many rapid requests/.test(error.message),
    );
  });
});

test('getTrackStreamUrl rejects unsafe or missing stream URLs and invalid JSON', async () => {
  await withFetch(() => ({body: {url: 'javascript:alert(1)'}}), async () => {
    await assert.rejects(provider.getTrackStreamUrl('1', 'MAX', context()), /no stream URL/);
  });
  await withFetch(() => ({body: {quality: 'Hi-Res'}}), async () => {
    await assert.rejects(provider.getTrackStreamUrl('1', 'MAX', context()), /no stream URL/);
  });
  await withFetch(() => ({body: 'not json'}), async () => {
    await assert.rejects(provider.getTrackStreamUrl('1', 'MAX', context()), /invalid response/);
  });
});

test('getTrackStreamUrl normalises expiresAt seconds and milliseconds', async () => {
  await withFetch(url => ({body: url.includes('/stream/seconds')
    ? {url: 'https://cdn.example/s.flac', format: 'flac', quality: 'Hi-Res', expiresAt: 2000000000}
    : {url: 'https://cdn.example/ms.flac', format: 'flac', quality: 'Hi-Res', expires_at: 1900000000000}}), async () => {
    const seconds = await provider.getTrackStreamUrl('seconds', 'HIRES', context());
    assert.equal(seconds.expiresAtMs, 2000000000000);
    const millis = await provider.getTrackStreamUrl('ms', 'HIRES', context());
    assert.equal(millis.expiresAtMs, 1900000000000);
  });
});

test('live NullBeat checks (set NULLBEAT_LIVE=1 to run)', {skip: process.env.NULLBEAT_LIVE !== '1'}, async () => {
  const dummy = '00000000-0000-0000-0000-000000000000';
  const tracks = await provider.searchTracks('never gonna give you up', 3, context({torboxKey: dummy, quality: 'MAX'}));
  assert.ok(tracks.length > 0, 'expected search results');
  for (const track of tracks) {
    assert.ok(track.id && track.title && track.artists.length > 0);
  }
  await assert.rejects(
    provider.getTrackStreamUrl(tracks[0].id, 'MAX', context({torboxKey: dummy, quality: 'MAX'})),
    error => error.code === 'VERIFY_REQUIRED',
  );
});
