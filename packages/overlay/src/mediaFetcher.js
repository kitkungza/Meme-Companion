'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
function loadSharedModule() {
  try {
    return require('@meme-companion/shared');
  } catch {
    return require('../vendor/shared');
  }
}

const { fetchWithTimeout, parseHttpUrl } = loadSharedModule();

const EXT_MIME_MAP = {
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.apng': 'image/apng',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
};

const DATA_URL_RE = /^data:((?:image|audio)\/[a-zA-Z0-9.+-]+)(?:;[a-zA-Z0-9=+-]+)*,([\s\S]+)$/;
const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;
const DEFAULT_JSON_MAX_BYTES = 2 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 64;

function normalizeForCompare(targetPath) {
  const resolved = path.resolve(targetPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function safeRealpath(targetPath) {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

function isPathWithinDir(targetPath, dirPath) {
  const rel = path.relative(normalizeForCompare(dirPath), normalizeForCompare(targetPath));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function isLocalPathAuthorized(filePath, allowedDirs, allowedPaths) {
  const resolved = safeRealpath(filePath);
  const normalizedTarget = normalizeForCompare(resolved);

  if (Array.isArray(allowedPaths)) {
    for (const candidate of allowedPaths) {
      if (typeof candidate === 'string' && candidate.length > 0) {
        if (normalizeForCompare(safeRealpath(candidate)) === normalizedTarget) {
          return true;
        }
      }
    }
  }

  if (Array.isArray(allowedDirs)) {
    for (const dir of allowedDirs) {
      if (typeof dir === 'string' && dir.length > 0) {
        if (isPathWithinDir(resolved, safeRealpath(dir))) {
          return true;
        }
      }
    }
  }

  return false;
}

function setBoundedCache(cache, key, value) {
  if (!cache) {
    return;
  }
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
}

function inferMimeFromPath(targetPath) {
  const ext = path.extname(targetPath).toLowerCase();
  return EXT_MIME_MAP[ext] || null;
}

function isMediaContentType(contentType) {
  return contentType.startsWith('image/') || contentType.startsWith('audio/');
}

async function readResponseBufferWithLimit(response, maxBytes, label = 'Payload') {
  const contentLengthHeader = response.headers && typeof response.headers.get === 'function'
    ? response.headers.get('content-length')
    : null;
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      if (response.body && typeof response.body.cancel === 'function') {
        await response.body.cancel().catch(() => {});
      }
      throw new Error(`${label} exceeds max allowed size (${maxBytes} bytes)`);
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (!value) {
          continue;
        }
        const chunk = Buffer.isBuffer(value)
          ? value
          : Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        totalBytes += chunk.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`${label} exceeds max allowed size (${maxBytes} bytes)`);
        }
        chunks.push(chunk);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, totalBytes);
  }

  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength > maxBytes) {
    throw new Error(`${label} exceeds max allowed size (${maxBytes} bytes)`);
  }
  return Buffer.from(arrayBuffer);
}

/**
 * Fetches JSON metadata from an http(s) URL while enforcing a streaming byte limit.
 */
async function fetchJsonWithLimit(rawUrl, options = {}) {
  const parsed = typeof rawUrl === 'string' ? parseHttpUrl(rawUrl) : null;
  if (!parsed) {
    return { ok: false, error: 'Only http/https URLs are allowed for JSON metadata' };
  }

  const maxBytes =
    Number.isFinite(options.maxBytes) && options.maxBytes > 0
      ? options.maxBytes
      : DEFAULT_JSON_MAX_BYTES;

  try {
    const response = await fetchWithTimeout(
      parsed.toString(),
      { method: 'GET', headers: { accept: 'application/json' } },
      options.timeoutMs ?? 8000,
      options.fetchImpl ?? globalThis.fetch,
    );

    const buffer = await readResponseBufferWithLimit(response, maxBytes, 'Metadata JSON');
    const bodyText = buffer.toString('utf8');

    if (!response.ok) {
      const snippet = bodyText.replace(/\s+/g, ' ').trim().slice(0, 120);
      const detail = snippet ? ` (${snippet})` : '';
      return {
        ok: false,
        error: `Metadata JSON request failed with HTTP ${response.status}${detail}`,
      };
    }

    let data;
    try {
      data = JSON.parse(bodyText);
    } catch {
      return {
        ok: false,
        error: 'Metadata JSON returned a non-JSON response (expected JSON)',
      };
    }

    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Converts a remote http(s) URL, authorized local image/audio path (`file://` or absolute path),
 * or safe `data:image/*` / `data:audio/*` URL into a renderer-safe `data:` URL.
 */
async function fetchMediaDataUrl(rawUrl, options = {}) {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    return { ok: false, error: 'Media URL must be a non-empty string' };
  }

  const trimmed = rawUrl.trim();
  const maxBytes =
    Number.isFinite(options.maxBytes) && options.maxBytes > 0
      ? options.maxBytes
      : DEFAULT_MAX_BYTES;

  if (trimmed.startsWith('data:')) {
    const match = DATA_URL_RE.exec(trimmed);
    if (!match) {
      return { ok: false, error: 'Only image/* and audio/* data URLs are supported' };
    }
    return {
      ok: true,
      dataUrl: trimmed,
      contentType: match[1].toLowerCase(),
    };
  }

  const httpUrl = parseHttpUrl(trimmed);
  if (httpUrl) {
    const cacheKey = httpUrl.toString();
    if (options.cache && options.cache.has(cacheKey)) {
      return options.cache.get(cacheKey);
    }

    try {
      const response = await fetchWithTimeout(
        cacheKey,
        { method: 'GET' },
        options.timeoutMs ?? 8000,
        options.fetchImpl ?? globalThis.fetch,
      );

      if (!response.ok) {
        if (response.body && typeof response.body.cancel === 'function') {
          await response.body.cancel().catch(() => {});
        }
        return {
          ok: false,
          error: `Media request failed with HTTP ${response.status} for ${cacheKey}`,
        };
      }

      const rawCt = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      let contentType = rawCt;
      if (!contentType || contentType === 'application/octet-stream' || contentType === 'binary/octet-stream') {
        contentType = inferMimeFromPath(httpUrl.pathname) || '';
      }

      if (!isMediaContentType(contentType)) {
        if (response.body && typeof response.body.cancel === 'function') {
          await response.body.cancel().catch(() => {});
        }
        return {
          ok: false,
          error: `Unsupported remote content-type "${rawCt || 'unknown'}" for ${cacheKey}`,
        };
      }

      const buffer = await readResponseBufferWithLimit(response, maxBytes, 'Media payload');
      const base64 = buffer.toString('base64');
      const result = {
        ok: true,
        dataUrl: `data:${contentType};base64,${base64}`,
        contentType,
      };
      setBoundedCache(options.cache, cacheKey, result);
      return result;
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  let localPath = null;
  if (trimmed.toLowerCase().startsWith('file://')) {
    try {
      localPath = fileURLToPath(trimmed);
    } catch {
      return { ok: false, error: 'Invalid file:// URL' };
    }
  } else if (path.isAbsolute(trimmed)) {
    localPath = path.resolve(trimmed);
  }

  if (localPath) {
    const contentType = inferMimeFromPath(localPath);
    if (!contentType) {
      return { ok: false, error: `Unsupported local media extension: ${path.extname(localPath)}` };
    }

    if (!isLocalPathAuthorized(localPath, options.allowedDirs, options.allowedPaths)) {
      return {
        ok: false,
        error: 'Local media path is outside authorized custom asset directories',
      };
    }

    try {
      const stat = await fs.promises.stat(localPath);
      if (!stat.isFile()) {
        return { ok: false, error: 'Local media target is not a regular file' };
      }
      if (stat.size > maxBytes) {
        return { ok: false, error: `Local media exceeds max allowed size (${maxBytes} bytes)` };
      }
      const bytes = await fs.promises.readFile(localPath);
      return {
        ok: true,
        dataUrl: `data:${contentType};base64,${bytes.toString('base64')}`,
        contentType,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return { ok: false, error: 'Unsupported media URL scheme' };
}

module.exports = {
  fetchMediaDataUrl,
  fetchJsonWithLimit,
  readResponseBufferWithLimit,
  inferMimeFromPath,
};
