import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  BUILTIN_CATALOG,
  MAX_COMPANIONS,
  createDefaultCompanion,
  type CatalogItem,
} from '@meme-companion/shared';
import { resolveOverlayRuntime } from '../src/overlayDiscovery';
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
