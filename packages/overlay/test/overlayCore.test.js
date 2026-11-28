'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const { clampToDisplays } = require('../src/bounds');
const {
  isPidAlive,
  acquireStartupLock,
  writeSessionFile,
  readLiveSession,
  createIdleShutdownController,
} = require('../src/sessionManager');
const { fetchJsonWithLimit, fetchMediaDataUrl } = require('../src/mediaFetcher');

function createTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('clampToDisplays keeps valid coordinates on primary and secondary monitors', () => {
  const displays = [
    { workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
    { bounds: { x: 1920, y: 0, width: 1920, height: 1080 } },
    { workArea: { x: -1920, y: 0, width: 1920, height: 1080 } },
  ];

  assert.deepEqual(clampToDisplays(120.4, 240.6, 180, 224, displays), { x: 120, y: 241 });
  assert.deepEqual(clampToDisplays(2100, 200, 180, 224, displays), { x: 2100, y: 200 });
  assert.deepEqual(clampToDisplays(-1200, 300, 180, 224, displays), { x: -1200, y: 300 });
});

test('clampToDisplays clamps off-screen disconnected monitor coordinates keeping >= 48px visible', () => {
  const primaryOnly = [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }];

  // Coordinates from a disconnected right/bottom monitor (x=3200, y=1500)
  const clampedRightBottom = clampToDisplays(3200, 1500, 180, 224, primaryOnly, 48);
  assert.deepEqual(clampedRightBottom, { x: 1872, y: 1032 });
  assert.ok(clampedRightBottom.x <= 1920 - 48);
  assert.ok(clampedRightBottom.y <= 1080 - 48);

  // Far negative off-screen coordinates from a disconnected left/top monitor
  const clampedLeftTop = clampToDisplays(-500, -400, 180, 224, primaryOnly, 48);
  assert.deepEqual(clampedLeftTop, { x: -132, y: -176 });
  assert.ok(clampedLeftTop.x + 180 >= 48);
  assert.ok(clampedLeftTop.y + 224 >= 48);
});

test('clampToDisplays clamps off-screen coordinates to the nearest connected display', () => {
  const dualDisplays = [
    { workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
    { workArea: { x: 1920, y: 0, width: 1920, height: 1080 } },
  ];

  const clamped = clampToDisplays(4500, 500, 180, 224, dualDisplays, 48);
  assert.deepEqual(clamped, { x: 3792, y: 500 });

  assert.deepEqual(clampToDisplays(100, 200, 180, 224, []), { x: 100, y: 200 });
});

test('isPidAlive identifies current process as alive and invalid/dead PIDs as false', () => {
  assert.equal(isPidAlive(process.pid), true);
  assert.equal(isPidAlive(0), false);
  assert.equal(isPidAlive(-1), false);
  assert.equal(isPidAlive(Number.NaN), false);
  assert.equal(isPidAlive(99999999), false);
});

test('writeSessionFile and readLiveSession validate live sessions and clean up dead or corrupt files', () => {
  const dir = createTempDir('meme-overlay-session-');
  try {
    const sessionPath = path.join(dir, 'nested', 'overlay-session.json');
    const info = {
      port: 51234,
      token: 'a'.repeat(64),
      pid: process.pid,
      startedAt: '2026-11-28T06:00:00.000Z',
    };

    writeSessionFile(sessionPath, info);
    assert.deepEqual(readLiveSession(sessionPath, () => true), info);
    assert.deepEqual(fs.readdirSync(path.dirname(sessionPath)), ['overlay-session.json']);

    // Dead PID removes stale file and returns null
    assert.equal(readLiveSession(sessionPath, () => false), null);
    assert.equal(fs.existsSync(sessionPath), false);

    // Corrupt JSON removes file and returns null
    fs.writeFileSync(sessionPath, '{bad json', 'utf8');
    assert.equal(readLiveSession(sessionPath, () => true), null);
    assert.equal(fs.existsSync(sessionPath), false);

    // Missing required fields removes file and returns null
    fs.writeFileSync(sessionPath, JSON.stringify({ port: 0, token: '', pid: -1 }), 'utf8');
    assert.equal(readLiveSession(sessionPath, () => true), null);
    assert.equal(fs.existsSync(sessionPath), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('acquireStartupLock serializes concurrent callers and recovers stale locks', () => {
  const dir = createTempDir('meme-overlay-lock-');
  try {
    const lockPath = path.join(dir, 'overlay-session.json.lock');

    const first = acquireStartupLock(lockPath, 15000);
    assert.ok(first && typeof first.release === 'function');

    // Second simultaneous attempt must fail while first holds active lock
    const second = acquireStartupLock(lockPath, 15000);
    assert.equal(second, null);

    // Release is idempotent and frees lock for next caller
    first.release();
    first.release();
    const third = acquireStartupLock(lockPath, 15000);
    assert.ok(third);
    third.release();

    // Simulate stale lock file left behind by crashed process
    fs.writeFileSync(lockPath, '99999\n', 'utf8');
    const oldTime = new Date(Date.now() - 30000);
    fs.utimesSync(lockPath, oldTime, oldTime);

    const recovered = acquireStartupLock(lockPath, 15000);
    assert.ok(recovered);
    recovered.release();
    assert.equal(fs.existsSync(lockPath), false);

    // Lock with dead PID and fresh mtime (< staleMs) recovers immediately
    fs.writeFileSync(lockPath, JSON.stringify({ pid: 99999999, createdAt: Date.now() }), 'utf8');
    const nowTime = new Date();
    fs.utimesSync(lockPath, nowTime, nowTime);
    const deadPidRecovered = acquireStartupLock(lockPath, 15000, () => false);
    assert.ok(deadPidRecovered);
    deadPidRecovered.release();
    assert.equal(fs.existsSync(lockPath), false);

    // Lock with live PID and fresh mtime is NOT broken
    fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, createdAt: Date.now() }), 'utf8');
    const liveHeld = acquireStartupLock(lockPath, 15000, () => true);
    assert.equal(liveHeld, null);
    fs.unlinkSync(lockPath);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('createIdleShutdownController fires after delay when 0 clients remain and cancels on reconnect', async () => {
  let shutdownCount = 0;
  const controller = createIdleShutdownController(60, () => {
    shutdownCount += 1;
  });

  controller.onClientConnected();
  controller.onClientConnected();
  assert.equal(controller.getClientCount(), 2);

  controller.onClientDisconnected();
  assert.equal(controller.getClientCount(), 1);
  await new Promise((r) => setTimeout(r, 90));
  assert.equal(shutdownCount, 0);

  // Drop to 0, then reconnect before timer expires
  controller.onClientDisconnected();
  assert.equal(controller.getClientCount(), 0);
  await new Promise((r) => setTimeout(r, 20));
  controller.onClientConnected();
  assert.equal(controller.getClientCount(), 1);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(shutdownCount, 0);

  // Drop to 0 and let timer fire
  controller.onClientDisconnected();
  assert.equal(controller.getClientCount(), 0);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(shutdownCount, 1);
});

test('fetchMediaDataUrl supports data URLs, remote HTTP fetches with cache, authorized local files, and rejects unsafe targets', async () => {
  const dir = createTempDir('meme-overlay-media-');
  const outsideDir = createTempDir('meme-overlay-outside-');
  try {
    const customDir = path.join(dir, 'custom');
    fs.mkdirSync(customDir, { recursive: true });
    const sampleGifPath = path.join(customDir, 'dance.gif');
    const gifBytes = Buffer.from('GIF89a\x01\x00\x01\x00', 'binary');
    fs.writeFileSync(sampleGifPath, gifBytes);

    // Sibling image in stateDir (outside custom/) must be rejected unless explicitly whitelisted
    const stateDirImgPath = path.join(dir, 'sibling.png');
    fs.writeFileSync(stateDirImgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const outsideSecretPath = path.join(outsideDir, 'secret.txt');
    fs.writeFileSync(outsideSecretPath, 'secret', 'utf8');
    const outsideImgPath = path.join(outsideDir, 'outside.png');
    fs.writeFileSync(outsideImgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    // Pass-through valid data URL
    const dataPass = await fetchMediaDataUrl('data:image/png;base64,AAAA');
    assert.equal(dataPass.ok, true);
    assert.equal(dataPass.dataUrl, 'data:image/png;base64,AAAA');

    // Reject unsafe schemes
    const badScheme = await fetchMediaDataUrl('javascript:alert(1)');
    assert.equal(badScheme.ok, false);
    const badData = await fetchMediaDataUrl('data:text/html;base64,PGgxPkhlbGxvPC9oMT4=');
    assert.equal(badData.ok, false);

    // Local file inside custom/ allowed directory (both path and file:// URL)
    const localFromPath = await fetchMediaDataUrl(sampleGifPath, { allowedDirs: [customDir] });
    assert.equal(localFromPath.ok, true);
    assert.equal(localFromPath.contentType, 'image/gif');
    assert.equal(localFromPath.dataUrl, `data:image/gif;base64,${gifBytes.toString('base64')}`);

    const localFromFileUrl = await fetchMediaDataUrl(pathToFileURL(sampleGifPath).href, {
      allowedDirs: [customDir],
    });
    assert.equal(localFromFileUrl.ok, true);
    assert.equal(localFromFileUrl.dataUrl, localFromPath.dataUrl);

    // Reject local files in parent stateDir outside custom/ and outside directories
    const blockedStateSibling = await fetchMediaDataUrl(stateDirImgPath, { allowedDirs: [customDir] });
    assert.equal(blockedStateSibling.ok, false);
    const blockedOutside = await fetchMediaDataUrl(outsideImgPath, { allowedDirs: [customDir] });
    assert.equal(blockedOutside.ok, false);
    const blockedText = await fetchMediaDataUrl(outsideSecretPath, { allowedDirs: [outsideDir] });
    assert.equal(blockedText.ok, false);

    // Explicitly whitelisted companion path outside allowedDirs works
    const allowedExplicit = await fetchMediaDataUrl(outsideImgPath, {
      allowedDirs: [customDir],
      allowedPaths: [outsideImgPath],
    });
    assert.equal(allowedExplicit.ok, true);
    assert.equal(allowedExplicit.contentType, 'image/png');

    // Remote HTTP fetch with in-memory caching
    let fetchCalls = 0;
    const cache = new Map();
    const mockFetch = async () => {
      fetchCalls += 1;
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'content-type': 'image/webp' },
      });
    };

    const remote1 = await fetchMediaDataUrl('https://cdn.7tv.app/emote/abc/4x.webp', {
      fetchImpl: mockFetch,
      cache,
    });
    const remote2 = await fetchMediaDataUrl('https://cdn.7tv.app/emote/abc/4x.webp', {
      fetchImpl: mockFetch,
      cache,
    });
    assert.equal(remote1.ok, true);
    assert.equal(remote1.contentType, 'image/webp');
    assert.equal(remote1.dataUrl, 'data:image/webp;base64,AQIDBA==');
    assert.equal(remote2.dataUrl, remote1.dataUrl);
    assert.equal(fetchCalls, 1);

    // HTTP failure returns clean error object
    const failRemote = await fetchMediaDataUrl('https://cdn.7tv.app/emote/missing/4x.webp', {
      fetchImpl: async () => new Response('Not found', { status: 404 }),
      cache,
    });
    assert.equal(failRemote.ok, false);
    assert.match(failRemote.error, /404/);

    // Oversized Content-Length header aborts without reading stream
    let headerBodyCancelled = false;
    let headerBodyPulled = 0;
    const headerStream = new ReadableStream(
      {
        pull(controller) {
          headerBodyPulled += 1;
          controller.enqueue(new Uint8Array(1024));
        },
        cancel() {
          headerBodyCancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const tooBigHeader = await fetchMediaDataUrl('https://cdn.7tv.app/emote/huge-header/4x.webp', {
      maxBytes: 2048,
      fetchImpl: async () =>
        new Response(headerStream, {
          status: 200,
          headers: { 'content-type': 'image/webp', 'content-length': '9999999' },
        }),
    });
    assert.equal(tooBigHeader.ok, false);
    assert.match(tooBigHeader.error, /exceeds max allowed size/i);
    assert.equal(headerBodyCancelled, true);
    assert.equal(headerBodyPulled, 0);

    // Chunked streaming response without Content-Length aborts early once cumulative bytes exceed maxBytes
    let chunkPulledCount = 0;
    let chunkStreamCancelled = false;
    const chunkedStream = new ReadableStream({
      pull(controller) {
        chunkPulledCount += 1;
        controller.enqueue(new Uint8Array(1024));
        if (chunkPulledCount >= 50) {
          controller.close();
        }
      },
      cancel() {
        chunkStreamCancelled = true;
      },
    });
    const tooBigStream = await fetchMediaDataUrl('https://cdn.7tv.app/emote/huge-stream/4x.webp', {
      maxBytes: 2500,
      fetchImpl: async () =>
        new Response(chunkedStream, {
          status: 200,
          headers: { 'content-type': 'image/webp' },
        }),
    });
    assert.equal(tooBigStream.ok, false);
    assert.match(tooBigStream.error, /exceeds max allowed size/i);
    assert.equal(chunkStreamCancelled, true);
    assert.ok(chunkPulledCount <= 4, `Expected early abort <= 4 chunks, got ${chunkPulledCount}`);

    // fetchJsonWithLimit also enforces streaming byte cap
    let jsonCancelled = false;
    const hugeJsonStream = new ReadableStream({
      pull(controller) {
        controller.enqueue(new TextEncoder().encode('x'.repeat(2048)));
      },
      cancel() {
        jsonCancelled = true;
      },
    });
    const tooBigJson = await fetchJsonWithLimit('https://codex-pet.org/pets/aemeath/pet.json', {
      maxBytes: 3000,
      fetchImpl: async () =>
        new Response(hugeJsonStream, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });
    assert.equal(tooBigJson.ok, false);
    assert.match(tooBigJson.error, /exceeds max allowed size/i);
    assert.equal(jsonCancelled, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});
