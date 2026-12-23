const BASE = 'https://nullbeat.thevolecitor.qzz.io';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUALITIES = ['MAX', 'HIRES', 'LOSSLESS', 'HIGH', 'LOW'];

// convert_nullbeat.py replaces this with a personal token in converted packages.
const PRESET_TOKEN = '';

function configurationError(message) {
  const error = new Error(message);
  error.code = 'VERIFY_REQUIRED';
  return error;
}

function setting(context, key) {
  const value = context?.settings?.[key]?.value;
  return value == null ? '' : String(value).trim();
}

function booleanSetting(context, key) {
  const value = context?.settings?.[key]?.value;
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === 0) return value === 1;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true' || lower === '1') return true;
    if (lower === 'false' || lower === '0') return false;
  }
  return null;
}

function normalizeQuality(value, fallback) {
  const upper = String(value ?? '').trim().toUpperCase();
  if (upper === 'MAX' || upper === 'AUTO') return 'MAX';
  if (upper === 'HIRES' || upper === 'HI-RES' || upper === 'HI_RES' || upper === 'HI_RES_LOSSLESS') return 'HIRES';
  if (upper === 'LOSSLESS' || upper === 'HIFI' || upper === 'CD' || upper === 'FLAC') return 'LOSSLESS';
  if (upper === 'HIGH' || upper === '320' || upper === '320KBPS' || upper === 'NORMAL' || upper === '160') return 'HIGH';
  if (upper === 'LOW' || upper === '96' || upper === '96KBPS') return 'LOW';
  return fallback || '';
}

function encodeBase64Url(text) {
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(value) {
  const text = String(value ?? '').trim().replace(/-/g, '+').replace(/_/g, '/');
  if (!text) return '';
  return atob(text + '='.repeat((4 - (text.length % 4)) % 4));
}

function decodeToken(value) {
  try {
    const parts = decodeBase64Url(value).split('|||');
    const key = (parts[0] || '').trim();
    if (!UUID_RE.test(key)) return null;
    const quality = parts[1] ? normalizeQuality(parts[1], '') : '';
    const atmosPart = (parts[2] || '').trim().toLowerCase();
    const atmos = atmosPart === '' ? null : (atmosPart === 'atmos' || atmosPart === 'true' || atmosPart === '1');
    return {key, quality: quality || '', atmos};
  } catch (_) {
    return null;
  }
}

function parseCredential(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  if (UUID_RE.test(value)) return {key: value, quality: '', atmos: null};
  if (/^https?:\/\//i.test(value)) {
    const path = value.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0];
    const segments = path.split('/').filter(Boolean);
    for (let i = 1; i < segments.length; i++) {
      if (segments[i] === 'manifest.json' || segments[i] === 'nullbeat.8spine.js') {
        const token = decodeToken(segments[i - 1]);
        if (token) return token;
      }
    }
    for (let i = segments.length - 1; i >= 0; i--) {
      const token = decodeToken(segments[i]);
      if (token) return token;
    }
    return null;
  }
  return decodeToken(value);
}

function resolveConfig(context) {
  const raw = setting(context, 'torboxKey');
  const parsed = raw ? parseCredential(raw) : (PRESET_TOKEN ? decodeToken(PRESET_TOKEN) : null);
  if (!parsed) {
    if (!raw) throw configurationError('NullBeat TorBox API key is not configured');
    throw configurationError('NullBeat expects a TorBox API key UUID or a NullBeat manifest/8spine link');
  }
  const requested = normalizeQuality(setting(context, 'quality'), '');
  const quality = QUALITIES.includes(requested) ? requested : (QUALITIES.includes(parsed.quality) ? parsed.quality : 'MAX');
  const configuredAtmos = booleanSetting(context, 'atmos');
  const atmos = configuredAtmos === null ? parsed.atmos === true : configuredAtmos;
  return {key: parsed.key, quality, atmos};
}

function tokenFor(config) {
  let payload = config.key + '|||' + config.quality;
  if (config.atmos) payload += '|||atmos';
  return encodeBase64Url(payload);
}

async function fetchJson(url) {
  const response = await fetch(url, {headers: {Accept: 'application/json'}});
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch (_) {
    data = null;
  }
  if (!response.ok) {
    const detail = (data && (data.notice?.message || data.error || data.message)) || ('HTTP ' + response.status);
    const error = new Error('NullBeat: ' + detail);
    if (response.status === 400 || response.status === 401 || response.status === 403) error.code = 'VERIFY_REQUIRED';
    throw error;
  }
  if (!data || typeof data !== 'object') throw new Error('NullBeat returned an invalid response');
  return data;
}

function toTrack(item) {
  if (!item || item.id == null) return null;
  const title = typeof item.title === 'string' ? item.title.trim() : '';
  // NullBeat joins every credited artist into one string. Splitting on commas
  // would break names such as "Tyler, The Creator", so keep it as one credit.
  const artist = typeof item.artist === 'string' ? item.artist.trim() : '';
  if (!title || !artist) return null;
  if (title.toLowerCase() === 'unknown' || artist.toLowerCase() === 'unknown') return null;
  const track = {id: String(item.id), title, artists: [artist]};
  if (typeof item.album === 'string' && item.album.trim()) track.album = item.album.trim();
  const duration = Number(item.duration);
  if (Number.isFinite(duration) && duration > 0) track.duration = duration;
  if (typeof item.isrc === 'string' && item.isrc.trim()) track.isrc = item.isrc.trim();
  return track;
}

async function searchTracks(query, limit, context) {
  const config = resolveConfig(context);
  const text = String(query ?? '').trim();
  if (!text) return [];
  const size = Math.max(1, Math.min(Number(limit) || 10, 50));
  const url = BASE + '/' + tokenFor(config) + '/search?q=' + encodeURIComponent(text)
    + '&limit=' + String(size) + '&type=track';
  const data = await fetchJson(url);
  if (!Array.isArray(data.tracks)) throw new Error('NullBeat returned an invalid search response');
  return data.tracks.map(toTrack).filter(Boolean).slice(0, size);
}

async function getTrackStreamUrl(trackId, quality, context) {
  const config = resolveConfig(context);
  const id = String(trackId ?? '').trim();
  if (!id) throw new Error('NullBeat: missing track ID');
  const requested = normalizeQuality(quality, '');
  const effective = {
    key: config.key,
    quality: QUALITIES.includes(requested) ? requested : config.quality,
    atmos: config.atmos,
  };
  const url = BASE + '/' + tokenFor(effective) + '/stream/' + encodeURIComponent(id)
    + '?quality=' + encodeURIComponent(effective.quality)
    + '&atmos=' + (effective.atmos ? 'true' : 'false');
  const data = await fetchJson(url);
  if (typeof data.url !== 'string' || !/^https?:\/\//i.test(data.url)) {
    throw new Error('NullBeat returned no stream URL for track ' + id);
  }

  const label = String(data.quality || '').trim();
  const format = String(data.format || '').trim().toLowerCase();
  const rawCodec = String(data.codec || '').trim().toLowerCase();
  const container = String(data.container || '').trim().toLowerCase();
  const isAtmos = /atmos/i.test(label) || rawCodec === 'eac3_joc' || rawCodec === 'ec-3';
  const isFlac = !isAtmos && (format === 'flac' || rawCodec.includes('flac') || container === 'flac'
    || /hi-?res|16bit|44\.1|lossless/i.test(label));

  let mimeType;
  let codecs;
  if (isAtmos) {
    mimeType = 'audio/mp4';
    codecs = 'ec-3';
  } else if (isFlac) {
    mimeType = 'audio/flac';
    codecs = 'flac';
  } else if (format === 'mp3') {
    mimeType = 'audio/mpeg';
    codecs = 'mp3';
  } else if (/aac|m4a|mp4|mov/i.test(format) || rawCodec.includes('aac') || rawCodec.includes('mp4a')) {
    mimeType = 'audio/mp4';
    codecs = 'mp4a.40.2';
  } else if (format === 'ogg' || format === 'opus') {
    mimeType = 'audio/ogg';
    codecs = rawCodec === 'opus' || format === 'opus' ? 'opus' : 'vorbis';
  } else {
    mimeType = 'audio/mp4';
    codecs = rawCodec || 'mp4a.40.2';
  }

  // The returned quality label reflects the actual fallback, so it wins over
  // the requested quality (e.g. a HIGH request that fell back to 96 kbps).
  let bitrate = 0;
  if (/320/.test(label)) bitrate = 320000;
  else if (/96/.test(label)) bitrate = 96000;
  else if (isAtmos || isFlac) bitrate = 0;
  else if (effective.quality === 'HIGH') bitrate = 320000;
  else if (effective.quality === 'LOW') bitrate = 96000;

  const qualityKey = (label || effective.quality).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const codecKey = isAtmos ? 'eac3-joc' : (isFlac ? 'flac' : (mimeType === 'audio/mpeg' ? 'mp3' : 'aac'));
  const stream = {
    url: data.url,
    mimeType,
    codecs,
    bitrate,
    variant: 'nullbeat-' + (qualityKey || effective.quality.toLowerCase()) + '-' + codecKey,
    provider: 'NullBeat',
    track: {
      sourceId: id,
      id,
      audioQuality: label || effective.quality,
      format: format || (isFlac ? 'flac' : 'm4a'),
      codec: codecs,
    },
  };
  const sampleRate = Number(data.sampleRate);
  if (Number.isFinite(sampleRate) && sampleRate > 0) stream.sampleRate = sampleRate;
  if (typeof data.isrc === 'string' && data.isrc.trim()) stream.track.isrc = data.isrc.trim();
  const expires = Number(data.expiresAt ?? data.expires_at);
  if (Number.isFinite(expires) && expires > 0) {
    stream.expiresAtMs = expires < 10000000000 ? expires * 1000 : expires;
  }
  return stream;
}

module.exports = {searchTracks, getTrackStreamUrl};
