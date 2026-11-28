import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  BUILTIN_CATALOG,
  MAX_COMPANIONS,
  createDefaultCompanion,
  type CatalogItem,
} from '@meme-companion/shared';
import { OverlayClient } from '../src/overlayClient';
import { resolveOverlayRuntime } from '../src/overlayDiscovery';
import { syncBundledOverlayCode } from '../src/overlayInstaller';
import { StateStore } from '../src/stateStore';

function createTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeMockFs(existingPaths: string[], files: Record<string, string> = {}) {
  const normalizedSet = new Set(existingPaths.map((p) => path.resolve(p)));
  const fileMap = new Map<string, string>(
    Object.entries(files).map(([k, v]) => [path.resolve(k), v]),
  );

  return {
    existsSync: (target: string) => {
      const resolved = path.resolve(target);
      return normalizedSet.has(resolved) || fileMap.has(resolved);
    },
    readFileSync: (target: string, _encoding: BufferEncoding) => {
      const resolved = path.resolve(target);
      const val = fileMap.get(resolved);
      if (val === undefined) {
        throw new Error(`ENOENT: ${resolved}`);
      }
      return val;
    },
  };
}

test('resolveOverlayRuntime prioritizes configuredPath over default-paths.json and sibling overlay', () => {
  const extPath = path.resolve('/repo/packages/extension');
  const configuredOverlay = path.resolve('/custom/overlay');
  const defaultOverlay = path.resolve('/default/overlay');
  const siblingOverlay = path.resolve('/repo/packages/overlay');

  const mock = makeMockFs(
    [
      path.join(configuredOverlay, 'main.js'),
      path.join(configuredOverlay, 'node_modules', '.bin', 'electron.cmd'),
      path.join(defaultOverlay, 'main.js'),
      path.join(defaultOverlay, 'node_modules', 'electron', 'dist', 'electron.exe'),
      path.join(siblingOverlay, 'main.js'),
      path.join(siblingOverlay, 'node_modules', 'electron', 'dist', 'electron.exe'),
    ],
    {
      [path.join(extPath, 'dist', 'default-paths.json')]: JSON.stringify({
        overlayDir: defaultOverlay,
      }),
    },
  );

  const res = resolveOverlayRuntime({
    configuredPath: configuredOverlay,
    extensionPath: extPath,
    platform: 'win32',
    ...mock,
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.overlayDir, configuredOverlay);
    assert.equal(res.entryScript, path.join(configuredOverlay, 'main.js'));
    assert.equal(res.electronBin, path.join(configuredOverlay, 'node_modules', '.bin', 'electron.cmd'));
    assert.equal(res.source, 'setting');
  }
});

test('resolveOverlayRuntime falls back to default-paths.json and finds hoisted workspace electron.exe on Windows', () => {
  const extPath = path.resolve('C:/Users/dev/.vscode/extensions/meme-companion');
  const defaultOverlay = path.resolve('/workspace/packages/overlay');
  const hoistedExe = path.resolve('/workspace/node_modules/electron/dist/electron.exe');
  const hoistedCmd = path.resolve('/workspace/node_modules/.bin/electron.cmd');

  const mock = makeMockFs(
    [
      path.join(defaultOverlay, 'main.js'),
      hoistedExe,
      hoistedCmd,
    ],
    {
      [path.join(extPath, 'dist', 'default-paths.json')]: JSON.stringify({
        overlayDir: defaultOverlay,
      }),
    },
  );

  const res = resolveOverlayRuntime({
    configuredPath: '   ',
    extensionPath: extPath,
    platform: 'win32',
    ...mock,
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.overlayDir, defaultOverlay);
    assert.equal(res.entryScript, path.join(defaultOverlay, 'main.js'));
    assert.equal(res.electronBin, hoistedExe);
    assert.equal(res.source, 'default-paths');
  }
});

test('resolveOverlayRuntime falls back to sibling ../overlay on POSIX when default-paths.json is missing', () => {
  const extPath = path.resolve('/workspace/packages/extension');
  const siblingOverlay = path.resolve('/workspace/packages/overlay');
  const posixBin = path.resolve('/workspace/node_modules/.bin/electron');

  const mock = makeMockFs([
    path.join(siblingOverlay, 'main.js'),
    posixBin,
  ]);

  const res = resolveOverlayRuntime({
    extensionPath: extPath,
    platform: 'linux',
    ...mock,
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.overlayDir, siblingOverlay);
    assert.equal(res.electronBin, posixBin);
    assert.equal(res.source, 'sibling');
  }
});

test('resolveOverlayRuntime returns { ok: false, reason } when runtime or electron binary is missing', () => {
  const extPath = path.resolve('/nowhere/packages/extension');
  const mockMissingAll = makeMockFs([]);

  const resAllMissing = resolveOverlayRuntime({
    extensionPath: extPath,
    platform: 'win32',
    ...mockMissingAll,
  });
  assert.equal(resAllMissing.ok, false);
  if (!resAllMissing.ok) {
    assert.match(resAllMissing.reason, /overlay/i);
  }

  const configuredNoBin = path.resolve('/broken/overlay');
  const mockNoElectron = makeMockFs([path.join(configuredNoBin, 'main.js')]);
  const resNoElectron = resolveOverlayRuntime({
    configuredPath: configuredNoBin,
    extensionPath: extPath,
    platform: 'win32',
    ...mockNoElectron,
  });
  assert.equal(resNoElectron.ok, false);
  if (!resNoElectron.ok) {
    assert.match(resNoElectron.reason, /electron/i);
  }
});

test('StateStore aligns stateFile, sessionFile, and customAssetsDir with overlay authorization contract', () => {
  const dir = createTempDir('meme-state-paths-');
  try {
    const store = new StateStore(dir);
    assert.equal(store.getSessionFilePath(), path.join(dir, 'overlay-session.json'));
    assert.equal(store.getStateFilePath(), path.join(dir, 'state.json'));
    assert.equal(store.getCustomAssetsDir(), path.join(dir, 'custom'));
    assert.equal(
      path.join(path.dirname(store.getStateFilePath()), 'custom'),
      store.getCustomAssetsDir(),
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('StateStore loads default empty state cleanly and persists companion CRUD + MAX_COMPANIONS = 8', () => {
  const dir = createTempDir('meme-state-crud-');
  try {
    const store = new StateStore(dir);
    const initial = store.loadState();
    assert.deepEqual(initial, {
      version: 1,
      companions: [],
      customItems: [],
      favorites: [],
    });

    for (let i = 0; i < MAX_COMPANIONS; i += 1) {
      const comp = createDefaultCompanion(BUILTIN_CATALOG[0].asset, `comp-${i}`, {
        x: 100 + i * 30,
        y: 120 + i * 20,
      });
      const res = store.addCompanion(comp);
      assert.equal(res.added, true);
      assert.equal(res.state.companions.length, i + 1);
    }

    const ninth = createDefaultCompanion(BUILTIN_CATALOG[1].asset, 'comp-overflow');
    const rejected = store.addCompanion(ninth);
    assert.equal(rejected.added, false);
    assert.match(rejected.reason ?? '', /8/);
    assert.equal(rejected.state.companions.length, MAX_COMPANIONS);

    const updated = store.updateCompanion('comp-0', {
      playMode: 'always',
      muted: false,
      size: 240,
      x: 500,
    });
    const found = updated.companions.find((c) => c.id === 'comp-0');
    assert.equal(found?.playMode, 'always');
    assert.equal(found?.muted, false);
    assert.equal(found?.size, 240);
    assert.equal(found?.x, 500);

    const removed = store.removeCompanion('comp-0');
    assert.equal(removed.companions.length, MAX_COMPANIONS - 1);
    assert.equal(removed.companions.some((c) => c.id === 'comp-0'), false);

    // Reload via fresh StateStore instance to verify disk persistence.
    const reloaded = new StateStore(dir).loadState();
    assert.equal(reloaded.companions.length, MAX_COMPANIONS - 1);
    assert.equal(reloaded.companions[0].id, 'comp-1');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('StateStore persists custom CatalogItem CRUD and deduplicates by id', () => {
  const dir = createTempDir('meme-state-custom-');
  try {
    const store = new StateStore(dir);
    const customItem: CatalogItem = {
      id: 'custom-aemeath-1',
      name: 'My Aemeath GIF',
      category: 'custom',
      previewUrl: 'https://cdn.example.com/aemeath.webp',
      tags: ['custom', 'aemeath'],
      description: 'Imported custom GIF',
      asset: {
        type: 'animated-image',
        imageUrl: 'https://cdn.example.com/aemeath.webp',
        caption: 'lalala~',
        source: 'custom',
      },
    };

    store.addCustomItem(customItem);
    store.addCustomItem({ ...customItem, name: 'My Aemeath Updated' });

    const loaded = new StateStore(dir).loadState();
    assert.equal(loaded.customItems.length, 1);
    assert.equal(loaded.customItems[0].name, 'My Aemeath Updated');

    const afterDelete = store.removeCustomItem('custom-aemeath-1');
    assert.equal(afterDelete.customItems.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('StateStore caches Codex Pet catalog for 24 hours and invalidates expired cache', () => {
  const dir = createTempDir('meme-state-codex-');
  try {
    const store = new StateStore(dir);
    assert.equal(store.loadCodexCache(), null);

    const samplePets: CatalogItem[] = [
      {
        id: 'codex-aemeath',
        name: 'Aemeath',
        category: 'codex-pet',
        previewUrl: 'https://assets.codex-pet.org/pets/aemeath/spritesheet.webp',
        tags: ['anime', 'chibi'],
        asset: {
          type: 'codex-spritesheet',
          slug: 'aemeath',
          spritesheetUrl: 'https://assets.codex-pet.org/pets/aemeath/spritesheet.webp',
          petJsonUrl: 'https://assets.codex-pet.org/pets/aemeath/pet.json',
        },
      },
    ];

    const t0 = 1_700_000_000_000;
    store.saveCodexCache(samplePets, t0);

    // Within 24h -> cache hit
    const hit = store.loadCodexCache(86_400_000, t0 + 86_400_000 - 1);
    assert.ok(hit);
    assert.equal(hit.length, 1);
    assert.equal(hit[0].id, 'codex-aemeath');

    // Past 24h -> expired miss
    const miss = store.loadCodexCache(86_400_000, t0 + 86_400_000 + 1);
    assert.equal(miss, null);

    // Corrupt cache -> graceful null
    const cacheFile = path.join(dir, 'cache', 'codex-pets.json');
    fs.writeFileSync(cacheFile, '{broken-json', 'utf8');
    assert.equal(store.loadCodexCache(), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function startMockOverlayServer(): Promise<{
  wss: WebSocketServer;
  port: number;
  close: () => Promise<void>;
}> {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((resolve, reject) => {
    wss.once('listening', () => resolve());
    wss.once('error', reject);
  });
  const addr = wss.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    wss,
    port,
    close: async () => {
      for (const client of wss.clients) {
        try {
          client.terminate();
        } catch {
          // Ignore terminate error.
        }
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}

test('OverlayClient coalesces concurrent tryConnectExisting() and ensureConnected() into one socket', async () => {
  const dir = createTempDir('meme-client-coalesce-');
  const server = await startMockOverlayServer();
  let connectionCount = 0;

  server.wss.on('connection', (ws: WebSocket) => {
    connectionCount += 1;
    setTimeout(() => {
      if (ws.readyState === ws.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'hello',
            session: { port: server.port, token: 'tok', pid: process.pid, startedAt: '' },
            companions: [],
          }),
        );
      }
    }, 60);
  });

  const store = new StateStore(dir);
  fs.writeFileSync(
    store.getSessionFilePath(),
    JSON.stringify({ port: server.port, token: 'tok', pid: process.pid, startedAt: '' }),
    'utf8',
  );

  const client = new OverlayClient({
    extensionPath: dir,
    stateStore: store,
    getConfiguredOverlayPath: () => '',
  });

  try {
    const results = await Promise.all([
      client.tryConnectExisting(),
      client.ensureConnected(),
      client.tryConnectExisting(),
    ]);
    assert.deepEqual(results, [true, true, true]);
    assert.equal(connectionCount, 1);
    assert.equal(client.isConnected(), true);
  } finally {
    client.dispose();
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('OverlayClient.dispose() mid-handshake closes pending socket after open before hello arrives', async () => {
  const dir = createTempDir('meme-client-dispose-');
  const server = await startMockOverlayServer();
  let serverClosed = false;
  const clientSeenOnServer = new Promise<void>((resolve) => {
    server.wss.on('connection', (ws: WebSocket) => {
      ws.on('close', () => {
        serverClosed = true;
      });
      // Intentionally do NOT send hello yet so handshake stays pending.
      resolve();
    });
  });

  const store = new StateStore(dir);
  fs.writeFileSync(
    store.getSessionFilePath(),
    JSON.stringify({ port: server.port, token: 'tok', pid: process.pid, startedAt: '' }),
    'utf8',
  );

  const client = new OverlayClient({
    extensionPath: dir,
    stateStore: store,
    getConfiguredOverlayPath: () => '',
  });

  try {
    const connectPromise = client.tryConnectExisting();
    await clientSeenOnServer;
    // Let client WS 'open' fire so we specifically hit the post-open, pre-hello window.
    await new Promise((r) => setTimeout(r, 40));

    const startedDisposeAt = Date.now();
    client.dispose();
    const ok = await connectPromise;
    const resolveElapsedMs = Date.now() - startedDisposeAt;
    assert.equal(ok, false);
    assert.equal(client.isConnected(), false);
    assert.ok(
      resolveElapsedMs < 500,
      `Expected dispose() to abort handshake immediately (<500ms), took ${resolveElapsedMs}ms`,
    );

    // Wait briefly for TCP FIN / close frame propagation on localhost.
    for (let i = 0; i < 20 && !serverClosed; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(serverClosed, true);
  } finally {
    client.dispose();
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('OverlayClient continues polling when spawned child exits with code 0 (lost startup lock)', async () => {
  const dir = createTempDir('meme-client-lockrace-');
  const server = await startMockOverlayServer();

  server.wss.on('connection', (ws: WebSocket) => {
    ws.send(
      JSON.stringify({
        type: 'hello',
        session: { port: server.port, token: 'tok', pid: process.pid, startedAt: '' },
        companions: [],
      }),
    );
  });

  const store = new StateStore(dir);
  const client = new OverlayClient({
    extensionPath: dir,
    stateStore: store,
    getConfiguredOverlayPath: () => '',
    spawnTimeoutMs: 2500,
    pollIntervalMs: 25,
    resolveRuntimeImpl: () => ({
      ok: true,
      overlayDir: dir,
      electronBin: 'electron.exe',
      entryScript: path.join(dir, 'main.js'),
      source: 'default-paths',
    }),
    spawnImpl: (() => {
      const fakeChild = new EventEmitter() as EventEmitter & { unref: () => void };
      fakeChild.unref = () => {};
      // Child immediately loses startup lock and exits with code 0 before session file appears.
      queueMicrotask(() => {
        fakeChild.emit('exit', 0, null);
      });
      return fakeChild as unknown as ChildProcess;
    }) as unknown as NonNullable<ConstructorParameters<typeof OverlayClient>[0]['spawnImpl']>,
  });

  // Winning sibling Electron writes overlay-session.json 120ms later.
  const writerTimer = setTimeout(() => {
    fs.writeFileSync(
      store.getSessionFilePath(),
      JSON.stringify({ port: server.port, token: 'tok', pid: process.pid, startedAt: '' }),
      'utf8',
    );
  }, 120);

  try {
    const ok = await client.ensureConnected();
    assert.equal(ok, true);
    assert.equal(client.isConnected(), true);
    assert.equal(client.getStatus().state, 'connected');
  } finally {
    clearTimeout(writerTimer);
    client.dispose();
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('OverlayClient fails fast when spawned child exits with non-zero exit code', async () => {
  const dir = createTempDir('meme-client-exit1-');
  const store = new StateStore(dir);

  const client = new OverlayClient({
    extensionPath: dir,
    stateStore: store,
    getConfiguredOverlayPath: () => '',
    spawnTimeoutMs: 5000,
    pollIntervalMs: 25,
    resolveRuntimeImpl: () => ({
      ok: true,
      overlayDir: dir,
      electronBin: 'electron.exe',
      entryScript: path.join(dir, 'main.js'),
      source: 'default-paths',
    }),
    spawnImpl: (() => {
      const fakeChild = new EventEmitter() as EventEmitter & { unref: () => void };
      fakeChild.unref = () => {};
      setTimeout(() => {
        fakeChild.emit('exit', 1, null);
      }, 20);
      return fakeChild as unknown as ChildProcess;
    }) as unknown as NonNullable<ConstructorParameters<typeof OverlayClient>[0]['spawnImpl']>,
  });

  try {
    const start = Date.now();
    const ok = await client.ensureConnected();
    const elapsed = Date.now() - start;
    assert.equal(ok, false);
    assert.equal(client.getStatus().state, 'error');
    assert.ok(elapsed < 1000, `Expected fast fail on non-zero exit, took ${elapsed}ms`);
  } finally {
    client.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('OverlayClient strips ELECTRON_RUN_AS_NODE from spawnImpl env and wires poseCycleMs', async () => {
  const dir = createTempDir('meme-client-env-');
  const server = await startMockOverlayServer();
  const receivedCommands: Array<Record<string, unknown>> = [];

  server.wss.on('connection', (ws: WebSocket) => {
    ws.on('message', (raw) => {
      receivedCommands.push(JSON.parse(raw.toString('utf8')) as Record<string, unknown>);
    });
    ws.send(
      JSON.stringify({
        type: 'hello',
        session: { port: server.port, token: 'tok', pid: process.pid, startedAt: '' },
        companions: [],
      }),
    );
  });

  const prevRunAsNode = process.env.ELECTRON_RUN_AS_NODE;
  process.env.ELECTRON_RUN_AS_NODE = '1';

  let capturedArgs: string[] = [];
  let capturedEnv: NodeJS.ProcessEnv | undefined;
  let currentCycleMs = 1200;

  const store = new StateStore(dir);
  const client = new OverlayClient({
    extensionPath: dir,
    stateStore: store,
    getConfiguredOverlayPath: () => '',
    getPoseCycleMs: () => currentCycleMs,
    spawnTimeoutMs: 2500,
    pollIntervalMs: 20,
    resolveRuntimeImpl: () => ({
      ok: true,
      overlayDir: dir,
      electronBin: 'electron.exe',
      entryScript: path.join(dir, 'main.js'),
      source: 'default-paths',
    }),
    spawnImpl: ((_cmd: string, args?: readonly string[], opts?: { env?: NodeJS.ProcessEnv }) => {
      capturedArgs = Array.isArray(args) ? [...args] : [];
      capturedEnv = opts?.env;
      const fakeChild = new EventEmitter() as EventEmitter & { unref: () => void };
      fakeChild.unref = () => {};
      setTimeout(() => {
        fs.writeFileSync(
          store.getSessionFilePath(),
          JSON.stringify({ port: server.port, token: 'tok', pid: process.pid, startedAt: '' }),
          'utf8',
        );
      }, 20);
      return fakeChild as unknown as ChildProcess;
    }) as NonNullable<ConstructorParameters<typeof OverlayClient>[0]['spawnImpl']>,
  });

  try {
    const ok = await client.ensureConnected();
    assert.equal(ok, true);
    assert.ok(capturedEnv, 'Expected spawnImpl to receive explicit env object');
    assert.equal('ELECTRON_RUN_AS_NODE' in capturedEnv, false);
    assert.equal(capturedEnv.ELECTRON_RUN_AS_NODE, undefined);

    const cycleIdx = capturedArgs.indexOf('--pose-cycle-ms');
    assert.ok(cycleIdx >= 0);
    assert.equal(capturedArgs[cycleIdx + 1], '1200');

    currentCycleMs = 800;
    const sent = await client.setConfig({ poseCycleMs: 800 });
    assert.equal(sent, true);

    await new Promise((r) => setTimeout(r, 40));
    assert.ok(
      receivedCommands.some((c) => c.type === 'set-config' && c.poseCycleMs === 1200),
      'Expected initial set-config on connect',
    );
    assert.ok(
      receivedCommands.some((c) => c.type === 'set-config' && c.poseCycleMs === 800),
      'Expected updated set-config from setConfig()',
    );
  } finally {
    if (prevRunAsNode === undefined) {
      delete process.env.ELECTRON_RUN_AS_NODE;
    } else {
      process.env.ELECTRON_RUN_AS_NODE = prevRunAsNode;
    }
    client.dispose();
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('OverlayClient respects autoRestore=false by starting empty, passing --no-restore on summon, and allowing explicit restore', async () => {
  const dir = createTempDir('meme-client-norestore-');
  const server = await startMockOverlayServer();
  const receivedCommands: Array<Record<string, unknown>> = [];

  server.wss.on('connection', (ws: WebSocket) => {
    ws.on('message', (raw) => {
      receivedCommands.push(JSON.parse(raw.toString('utf8')) as Record<string, unknown>);
    });
    ws.send(
      JSON.stringify({
        type: 'hello',
        session: { port: server.port, token: 'tok', pid: process.pid, startedAt: '' },
        companions: [],
      }),
    );
  });

  const store = new StateStore(dir);
  for (let i = 0; i < MAX_COMPANIONS; i += 1) {
    store.addCompanion(
      createDefaultCompanion(BUILTIN_CATALOG[0].asset, `saved-${i}`, { x: 100 + i * 10, y: 100 }),
    );
  }
  assert.equal(store.loadState().companions.length, MAX_COMPANIONS);

  const spawnArgsList: string[][] = [];
  const client = new OverlayClient({
    extensionPath: dir,
    stateStore: store,
    getConfiguredOverlayPath: () => '',
    getAutoRestore: () => false,
    spawnTimeoutMs: 2500,
    pollIntervalMs: 20,
    resolveRuntimeImpl: () => ({
      ok: true,
      overlayDir: dir,
      electronBin: 'electron.exe',
      entryScript: path.join(dir, 'main.js'),
      source: 'default-paths',
    }),
    spawnImpl: ((_cmd: string, args?: readonly string[]) => {
      spawnArgsList.push(Array.isArray(args) ? [...args] : []);
      const fakeChild = new EventEmitter() as EventEmitter & { unref: () => void };
      fakeChild.unref = () => {};
      setTimeout(() => {
        fs.writeFileSync(
          store.getSessionFilePath(),
          JSON.stringify({ port: server.port, token: 'tok', pid: process.pid, startedAt: '' }),
          'utf8',
        );
      }, 20);
      return fakeChild as unknown as ChildProcess;
    }) as NonNullable<ConstructorParameters<typeof OverlayClient>[0]['spawnImpl']>,
  });

  try {
    // With autoRestore=false and no live overlay, active companions start empty despite 8 saved on disk.
    assert.equal(client.getCompanions().length, 0);
    assert.equal(client.getSavedCompanions().length, MAX_COMPANIONS);

    const newComp = createDefaultCompanion(BUILTIN_CATALOG[1].asset, 'fresh-1');
    const spawnRes = await client.spawnCompanion(newComp);
    assert.equal(spawnRes.ok, true);
    assert.equal(spawnArgsList.length, 1);
    assert.equal(spawnArgsList[0].includes('--no-restore'), true);

    await new Promise((r) => setTimeout(r, 40));
    assert.ok(
      receivedCommands.some(
        (c) => c.type === 'spawn' && (c.companion as { id?: string })?.id === 'fresh-1',
      ),
    );

    // Disconnecting drops active companions back to [] while autoRestore=false, and restoreOverlay() omits --no-restore.
    await client.shutdownOverlay();
    assert.equal(client.getCompanions().length, 0);
    if (fs.existsSync(store.getSessionFilePath())) {
      fs.unlinkSync(store.getSessionFilePath());
    }

    const restored = await client.restoreOverlay(true);
    assert.equal(restored, true);
    assert.equal(spawnArgsList.length, 2);
    assert.equal(spawnArgsList[1].includes('--no-restore'), false);
  } finally {
    client.dispose();
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveOverlayRuntime prefers managedRuntimeDir over default-paths and sibling', () => {
  const extPath = path.resolve('/ext/installed');
  const managedDir = path.resolve('/storage/overlay-runtime');
  const mockFs = makeMockFs([
    path.join(managedDir, 'main.js'),
    path.join(managedDir, 'node_modules', 'electron', 'dist', 'electron.exe'),
  ]);

  const res = resolveOverlayRuntime({
    extensionPath: extPath,
    managedRuntimeDir: managedDir,
    platform: 'win32',
    existsSync: mockFs.existsSync,
    readFileSync: mockFs.readFileSync,
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.source, 'managed');
    assert.equal(res.overlayDir, managedDir);
  }
});

test('syncBundledOverlayCode syncs overlay-app into managed runtime and preserves node_modules', () => {
  const root = createTempDir('meme-sync-');
  const extDir = path.join(root, 'ext');
  const bundledDir = path.join(extDir, 'overlay-app');
  const managedDir = path.join(root, 'managed');
  try {
    fs.mkdirSync(path.join(bundledDir, 'renderer'), { recursive: true });
    fs.mkdirSync(path.join(bundledDir, 'vendor', 'shared'), { recursive: true });
    fs.writeFileSync(path.join(bundledDir, 'main.js'), '// v1', 'utf8');
    fs.writeFileSync(path.join(bundledDir, 'preload.js'), '// preload', 'utf8');
    fs.writeFileSync(path.join(bundledDir, 'package.json'), '{"name":"rt"}', 'utf8');
    fs.writeFileSync(path.join(bundledDir, 'runtime-version.json'), '{"version":"0.1.0"}', 'utf8');
    fs.writeFileSync(path.join(bundledDir, 'renderer', 'index.html'), '<html></html>', 'utf8');
    fs.writeFileSync(path.join(bundledDir, 'vendor', 'shared', 'index.js'), 'module.exports={};', 'utf8');

    // Simulate pre-existing Electron node_modules inside managedDir.
    fs.mkdirSync(path.join(managedDir, 'node_modules', 'electron'), { recursive: true });
    fs.writeFileSync(path.join(managedDir, 'node_modules', 'electron', 'sentinel.txt'), 'keep', 'utf8');

    assert.equal(syncBundledOverlayCode(extDir, managedDir), true);
    assert.equal(fs.readFileSync(path.join(managedDir, 'main.js'), 'utf8'), '// v1');
    assert.equal(
      fs.readFileSync(path.join(managedDir, 'node_modules', 'electron', 'sentinel.txt'), 'utf8'),
      'keep',
    );

    // Update bundled code version -> managed runtime updates without touching node_modules.
    fs.writeFileSync(path.join(bundledDir, 'main.js'), '// v2', 'utf8');
    fs.writeFileSync(path.join(bundledDir, 'runtime-version.json'), '{"version":"0.2.0"}', 'utf8');
    assert.equal(syncBundledOverlayCode(extDir, managedDir), true);
    assert.equal(fs.readFileSync(path.join(managedDir, 'main.js'), 'utf8'), '// v2');
    assert.equal(
      fs.readFileSync(path.join(managedDir, 'node_modules', 'electron', 'sentinel.txt'), 'utf8'),
      'keep',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
