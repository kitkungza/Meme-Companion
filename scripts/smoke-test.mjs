import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveElectronBinary() {
  const winCandidate = path.join(ROOT_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
  if (process.platform === 'win32' && fs.existsSync(winCandidate)) {
    return winCandidate;
  }
  const resolved = require('electron');
  assert.equal(typeof resolved, 'string', 'Expected electron package to resolve to binary path');
  assert.ok(fs.existsSync(resolved), `Electron binary does not exist at ${resolved}`);
  return resolved;
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

async function waitForSessionFile(sessionFile, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(sessionFile)) {
      try {
        const raw = fs.readFileSync(sessionFile, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && parsed.port && parsed.token && parsed.pid) {
          return parsed;
        }
      } catch {
        // Retry until atomic write completes.
      }
    }
    await sleep(100);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${sessionFile}`);
}

function expectUnauthorizedRejection(port, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}?token=wrong`);
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          ws.terminate();
        } catch {
          // Ignore terminate error.
        }
        reject(new Error('Timed out waiting for unauthorized WebSocket rejection (4401)'));
      }
    }, timeoutMs);

    ws.on('open', () => {
      // Server sends close(4401) right after connection upgrade; wait for close event.
    });

    ws.on('close', (code, reasonBuffer) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      const reason = reasonBuffer ? reasonBuffer.toString('utf8') : '';
      try {
        assert.equal(code, 4401, `Expected close code 4401, got ${code} (${reason})`);
        resolve();
      } catch (err) {
        reject(err);
      }
    });

    ws.on('error', (err) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
  });
}

function createJsonMessageQueue(ws) {
  const messages = [];
  const waiters = [];

  ws.on('message', (data) => {
    const parsed = JSON.parse(data.toString('utf8'));
    for (let i = 0; i < waiters.length; i += 1) {
      const waiter = waiters[i];
      if (waiter.predicate(parsed)) {
        waiters.splice(i, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(parsed);
        return;
      }
    }
    messages.push(parsed);
  });

  function waitFor(predicate, label, timeoutMs = 5000) {
    for (let i = 0; i < messages.length; i += 1) {
      if (predicate(messages[i])) {
        const [matched] = messages.splice(i, 1);
        return Promise.resolve(matched);
      }
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = waiters.findIndex((w) => w.timer === timer);
        if (idx !== -1) {
          waiters.splice(idx, 1);
        }
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`));
      }, timeoutMs);
      waiters.push({ predicate, resolve, reject, timer });
    });
  }

  return { waitFor };
}

async function connectAuthenticatedClient(port, token, label) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}?token=${encodeURIComponent(token)}`);
  const queue = createJsonMessageQueue(ws);

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out connecting ${label}`));
    }, 5000);
    ws.once('open', () => {
      clearTimeout(timer);
      resolve();
    });
    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  const hello = await queue.waitFor((msg) => msg.type === 'hello', `${label} hello`);
  assert.equal(hello.type, 'hello');
  return { ws, queue };
}

async function closeClient(ws) {
  if (!ws || ws.readyState === WebSocket.CLOSED) {
    return;
  }
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        ws.terminate();
      } catch {
        // Ignore terminate error.
      }
      resolve();
    }, 1500);
    ws.once('close', () => {
      clearTimeout(timer);
      resolve();
    });
    ws.close(1000, 'Smoke test done');
  });
}

function forceKillProcessTree(pid) {
  if (!isPidAlive(pid)) {
    return;
  }
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Ignore already exited.
    }
  }
}

async function waitForExit(child, timeoutMs = 5000) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return { code: child.exitCode, signal: child.signalCode };
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Overlay process did not exit within ${timeoutMs}ms`));
    }, timeoutMs);
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });
}

async function runSmokeTest() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meme-companion-smoke-'));
  const sessionFile = path.join(tempDir, 'overlay-session.json');
  const stateFile = path.join(tempDir, 'overlay-state.json');
  const electronBin = resolveElectronBinary();
  const mainJs = path.join(ROOT_DIR, 'packages', 'overlay', 'main.js');

  let child = null;
  let client1 = null;
  let client2 = null;
  let stderrLog = '';
  let stdoutLog = '';

  try {
    console.log(`[smoke] Spawning Electron overlay: ${electronBin}`);
    const spawnEnv = { ...process.env };
    delete spawnEnv.ELECTRON_RUN_AS_NODE;

    child = spawn(
      electronBin,
      [
        mainJs,
        '--session-file',
        sessionFile,
        '--state-file',
        stateFile,
        '--idle-exit-ms',
        '1500',
      ],
      {
        cwd: ROOT_DIR,
        env: spawnEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    child.stdout.on('data', (chunk) => {
      stdoutLog += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderrLog += chunk.toString('utf8');
    });

    const session = await waitForSessionFile(sessionFile, 10000);
    assert.ok(
      Number.isInteger(session.port) && session.port > 0 && session.port <= 65535,
      `Invalid session port: ${session.port}`,
    );
    assert.match(session.token, /^[0-9a-f]{64}$/i, 'Session token must be 64-char hex');
    assert.ok(Number.isInteger(session.pid) && session.pid > 0, 'Session pid must be positive integer');
    assert.ok(isPidAlive(session.pid), `Overlay PID ${session.pid} is not alive`);
    console.log(`[smoke] Session live on port ${session.port}, pid ${session.pid}`);

    await expectUnauthorizedRejection(session.port);
    console.log('[smoke] Verified unauthorized WS connection rejected with 4401');

    client1 = await connectAuthenticatedClient(session.port, session.token, 'client1');
    client2 = await connectAuthenticatedClient(session.port, session.token, 'client2');
    console.log('[smoke] Connected 2 authenticated WS clients');

    const aemeathCompanion = {
      id: 'smoke-aemeath',
      name: 'Aemeath (Lalala)',
      asset: {
        type: 'builtin-rig',
        rigId: 'aemeath-lalala',
        caption: 'Lalala~',
      },
      x: 120,
      y: 120,
      size: 180,
      playMode: 'hover',
      muted: true,
      poseIndex: 0,
      visible: true,
    };

    const pngCompanion = {
      id: 'smoke-png',
      name: 'Smoke PNG',
      asset: {
        type: 'animated-image',
        imageUrl: TINY_PNG_DATA_URL,
        caption: 'Smoke PNG',
        source: 'custom',
      },
      x: 340,
      y: 140,
      size: 180,
      playMode: 'hover',
      muted: true,
      poseIndex: 0,
      visible: true,
    };

    client1.ws.send(JSON.stringify({ type: 'spawn', companion: aemeathCompanion }));
    client1.ws.send(JSON.stringify({ type: 'spawn', companion: pngCompanion }));

    const twoCompanionsSync = await client2.queue.waitFor(
      (msg) =>
        msg.type === 'state-sync' &&
        Array.isArray(msg.companions) &&
        msg.companions.some((c) => c.id === 'smoke-aemeath') &&
        msg.companions.some((c) => c.id === 'smoke-png'),
      'client2 state-sync with both companions',
    );
    assert.equal(twoCompanionsSync.companions.length, 2);
    console.log('[smoke] Verified client2 received state-sync with Aemeath + animated-image companions');

    client1.ws.send(
      JSON.stringify({
        type: 'update',
        id: 'smoke-aemeath',
        patch: { x: 99999, y: 99999, size: 240, playMode: 'always' },
      }),
    );
    client1.ws.send(JSON.stringify({ type: 'next-pose', id: 'smoke-aemeath' }));

    const updatedSync = await client2.queue.waitFor((msg) => {
      if (msg.type !== 'state-sync' || !Array.isArray(msg.companions)) {
        return false;
      }
      const target = msg.companions.find((c) => c.id === 'smoke-aemeath');
      return (
        target &&
        target.size === 240 &&
        target.playMode === 'always' &&
        target.poseIndex === 1
      );
    }, 'clamped & posed state-sync');

    const syncedAemeath = updatedSync.companions.find((c) => c.id === 'smoke-aemeath');
    assert.ok(syncedAemeath, 'smoke-aemeath missing from state-sync');
    assert.ok(syncedAemeath.x < 99999, `Expected x < 99999 after clamping, got ${syncedAemeath.x}`);
    assert.ok(syncedAemeath.y < 99999, `Expected y < 99999 after clamping, got ${syncedAemeath.y}`);
    assert.equal(syncedAemeath.size, 240);
    assert.equal(syncedAemeath.playMode, 'always');
    assert.equal(syncedAemeath.poseIndex, 1);

    assert.ok(fs.existsSync(stateFile), `Expected state file at ${stateFile}`);
    const persisted = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.ok(Array.isArray(persisted.companions), 'Expected persisted.companions array');
    const persistedAemeath = persisted.companions.find((c) => c.id === 'smoke-aemeath');
    assert.deepEqual(persistedAemeath, syncedAemeath);
    console.log(
      `[smoke] Verified off-screen clamping (${syncedAemeath.x}, ${syncedAemeath.y}), size=240, playMode=always, poseIndex=1, and disk persistence`,
    );

    await closeClient(client1.ws);
    client1 = null;
    await sleep(2000);
    assert.equal(child.exitCode, null, 'Overlay should stay alive while client2 is connected');
    assert.ok(isPidAlive(session.pid), 'Overlay PID should still be alive while client2 is connected');
    console.log('[smoke] Verified overlay survived client1 disconnect for > 1500ms while client2 remained connected');

    await closeClient(client2.ws);
    client2 = null;

    const exitResult = await waitForExit(child, 5000);
    assert.equal(
      exitResult.code,
      0,
      `Expected clean overlay exit code 0, got code=${exitResult.code} signal=${exitResult.signal}`,
    );
    assert.equal(
      fs.existsSync(sessionFile),
      false,
      'Expected overlay-session.json to be removed on clean shutdown',
    );
    console.log('[smoke] Verified clean auto-exit (code 0) and session file cleanup');
    console.log('SMOKE TEST PASSED');
  } catch (err) {
    if (stdoutLog.trim()) {
      console.error('[smoke] Overlay stdout:\n' + stdoutLog);
    }
    if (stderrLog.trim()) {
      console.error('[smoke] Overlay stderr:\n' + stderrLog);
    }
    throw err;
  } finally {
    await closeClient(client1?.ws);
    await closeClient(client2?.ws);

    if (child && child.exitCode === null && child.signalCode === null) {
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignore kill error.
      }
      await sleep(500);
      if (child.exitCode === null && child.signalCode === null && child.pid) {
        forceKillProcessTree(child.pid);
      }
    }

    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore temp dir cleanup error.
    }
  }
}

runSmokeTest().catch((err) => {
  console.error('[smoke] FAILED:', err);
  process.exit(1);
});
