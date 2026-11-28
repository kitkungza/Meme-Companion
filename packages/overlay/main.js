'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { app, BrowserWindow, dialog, ipcMain, Menu, screen } = require('electron');
const { WebSocketServer, WebSocket } = require('ws');
function loadSharedModule() {
  try {
    return require('@meme-companion/shared');
  } catch {
    return require('./vendor/shared');
  }
}

const {
  AEMEATH_POSES,
  MAX_COMPANIONS,
  SIZE_PX,
  SOUND_PRESETS,
  VALID_SOUND_PRESETS,
  ensureIpv4First,
  inferDefaultSoundPreset,
} = loadSharedModule();

const { clampToDisplays } = require('./src/bounds');
const {
  acquireStartupLock,
  createIdleShutdownController,
  readLiveSession,
  writeJsonAtomic,
  writeSessionFile,
} = require('./src/sessionManager');
const { fetchJsonWithLimit, fetchMediaDataUrl } = require('./src/mediaFetcher');

const CAPTION_EXTRA_HEIGHT = 44;
const MIN_SIZE_PX = 100;
const MAX_SIZE_PX = 280;
const DEFAULT_IDLE_EXIT_MS = 5000;
const DEFAULT_POSE_CYCLE_MS = 2500;
const MIN_POSE_CYCLE_MS = 500;
const MAX_POSE_CYCLE_MS = 30000;
const MAX_JSON_BYTES = 2 * 1024 * 1024;

ensureIpv4First();
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

function clampPoseCycleMs(raw, fallback = DEFAULT_POSE_CYCLE_MS) {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return fallback;
  }
  return Math.max(MIN_POSE_CYCLE_MS, Math.min(MAX_POSE_CYCLE_MS, Math.round(raw)));
}

function parseCliArgs(argv) {
  const result = {
    sessionFile: null,
    stateFile: null,
    idleExitMs: DEFAULT_IDLE_EXIT_MS,
    poseCycleMs: DEFAULT_POSE_CYCLE_MS,
    restore: true,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--session-file' && i + 1 < argv.length) {
      result.sessionFile = path.resolve(argv[++i]);
    } else if (arg.startsWith('--session-file=')) {
      result.sessionFile = path.resolve(arg.slice('--session-file='.length));
    } else if (arg === '--state-file' && i + 1 < argv.length) {
      result.stateFile = path.resolve(argv[++i]);
    } else if (arg.startsWith('--state-file=')) {
      result.stateFile = path.resolve(arg.slice('--state-file='.length));
    } else if (arg === '--idle-exit-ms' && i + 1 < argv.length) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed >= 0) {
        result.idleExitMs = parsed;
      }
    } else if (arg.startsWith('--idle-exit-ms=')) {
      const parsed = Number(arg.slice('--idle-exit-ms='.length));
      if (Number.isFinite(parsed) && parsed >= 0) {
        result.idleExitMs = parsed;
      }
    } else if (arg === '--pose-cycle-ms' && i + 1 < argv.length) {
      result.poseCycleMs = clampPoseCycleMs(Number(argv[++i]), DEFAULT_POSE_CYCLE_MS);
    } else if (arg.startsWith('--pose-cycle-ms=')) {
      result.poseCycleMs = clampPoseCycleMs(
        Number(arg.slice('--pose-cycle-ms='.length)),
        DEFAULT_POSE_CYCLE_MS,
      );
    } else if (arg === '--no-restore') {
      result.restore = false;
    }
  }

  return result;
}

function timingSafeTokenMatch(candidate, expected) {
  if (typeof candidate !== 'string' || typeof expected !== 'string') {
    return false;
  }
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

function clampSize(rawSize, fallback = SIZE_PX.medium) {
  if (!Number.isFinite(rawSize)) {
    return fallback;
  }
  return Math.max(MIN_SIZE_PX, Math.min(MAX_SIZE_PX, Math.round(rawSize)));
}

function isMultiPoseAemeath(companion) {
  return (
    companion &&
    companion.asset &&
    companion.asset.type === 'builtin-rig' &&
    companion.asset.rigId === 'aemeath-lalala' &&
    !companion.asset.lockedPoseId
  );
}

function isValidCompanionInput(raw) {
  return Boolean(
    raw &&
      typeof raw === 'object' &&
      typeof raw.id === 'string' &&
      raw.id.trim().length > 0 &&
      raw.asset &&
      typeof raw.asset === 'object' &&
      typeof raw.asset.type === 'string',
  );
}

function getWindowBoundsForCompanion(companion, displays) {
  const size = clampSize(companion.size, SIZE_PX.medium);
  const width = size;
  const height = size + CAPTION_EXTRA_HEIGHT;
  const clamped = clampToDisplays(companion.x, companion.y, width, height, displays);
  return {
    x: clamped.x,
    y: clamped.y,
    width,
    height,
    size,
  };
}

function normalizeCompanion(raw, displays) {
  const size = clampSize(raw.size, SIZE_PX.medium);
  const bounds = getWindowBoundsForCompanion({ ...raw, size }, displays);
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Meme Companion';
  const rawAudioPath =
    typeof raw.audioPath === 'string' && raw.audioPath.trim()
      ? raw.audioPath.trim()
      : raw.asset && typeof raw.asset.audioPath === 'string' && raw.asset.audioPath.trim()
        ? raw.asset.audioPath.trim()
        : undefined;
  const soundPreset =
    typeof raw.soundPreset === 'string' && VALID_SOUND_PRESETS.has(raw.soundPreset)
      ? raw.soundPreset
      : rawAudioPath
        ? 'custom'
        : inferDefaultSoundPreset(name, raw.asset);
  return {
    id: raw.id.trim(),
    name,
    asset: raw.asset,
    x: bounds.x,
    y: bounds.y,
    size,
    playMode: raw.playMode === 'always' ? 'always' : 'hover',
    muted: typeof raw.muted === 'boolean' ? raw.muted : false,
    soundPreset,
    ...(rawAudioPath ? { audioPath: rawAudioPath } : {}),
    poseIndex:
      typeof raw.poseIndex === 'number' && Number.isFinite(raw.poseIndex) && raw.poseIndex >= 0
        ? Math.floor(raw.poseIndex)
        : 0,
    visible: typeof raw.visible === 'boolean' ? raw.visible : true,
  };
}

function loadStateCompanions(stateFile, displays) {
  if (!stateFile || !fs.existsSync(stateFile)) {
    return [];
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    const rawList = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray(parsed.companions)
        ? parsed.companions
        : [];
    const seen = new Set();
    const companions = [];
    for (const item of rawList) {
      if (companions.length >= MAX_COMPANIONS) {
        break;
      }
      if (!isValidCompanionInput(item)) {
        continue;
      }
      const normalized = normalizeCompanion(item, displays);
      if (!seen.has(normalized.id)) {
        seen.add(normalized.id);
        companions.push(normalized);
      }
    }
    return companions;
  } catch {
    return [];
  }
}

function saveStateCompanions(stateFile, companions) {
  if (!stateFile) {
    return;
  }
  let baseObject = { version: 1 };
  if (fs.existsSync(stateFile)) {
    try {
      const existing = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
        baseObject = { ...existing, version: existing.version ?? 1 };
      }
    } catch {
      // Overwrite corrupt state file cleanly with canonical companion state.
    }
  }
  writeJsonAtomic(stateFile, {
    ...baseObject,
    companions,
  });
}

// Keep the singleton overlay alive when 0 companion windows are open.
app.on('window-all-closed', () => {});

async function bootstrapOverlay() {
  const args = parseCliArgs(process.argv.slice(1));
  const sessionFile =
    args.sessionFile || path.join(app.getPath('userData'), 'overlay-session.json');
  const stateFile =
    args.stateFile || path.join(path.dirname(sessionFile), 'overlay-state.json');
  const lockPath = `${sessionFile}.lock`;

  const startupLock = acquireStartupLock(lockPath, 15000);
  if (!startupLock) {
    app.exit(0);
    return;
  }

  let wss = null;
  let idleController = null;
  let shuttingDown = false;
  let sessionInfo = null;
  let shouldExitExisting = false;
  let currentPoseCycleMs = args.poseCycleMs;

  const token = crypto.randomBytes(32).toString('hex');
  const companions = new Map();
  const windowsById = new Map();
  const windowIdToCompanionId = new Map();
  const closingWindowIds = new Set();
  const clients = new Set();
  const mediaCache = new Map();

  function getCompanionsSnapshot() {
    return Array.from(companions.values());
  }

  function persistState() {
    try {
      saveStateCompanions(stateFile, getCompanionsSnapshot());
    } catch {
      // Non-fatal persistence error; keep runtime responsive.
    }
  }

  function sendWsMessage(ws, payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function broadcastEvent(event) {
    const serialized = JSON.stringify(event);
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized);
      }
    }
  }

  function sendWindowUpdate(win, companion) {
    if (!win || win.isDestroyed()) {
      return;
    }
    if (!win.webContents.isLoadingMainFrame()) {
      win.webContents.send('companion:update', {
        ...companion,
        poseCycleMs: currentPoseCycleMs,
      });
    }
  }

  function syncWindowBoundsAndVisibility(win, companion) {
    if (!win || win.isDestroyed()) {
      return;
    }
    const displays = screen.getAllDisplays();
    const bounds = getWindowBoundsForCompanion(companion, displays);
    companion.x = bounds.x;
    companion.y = bounds.y;
    companion.size = bounds.size;

    win.setBounds({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    });

    if (companion.visible) {
      if (!win.isVisible()) {
        win.showInactive();
      }
    } else if (win.isVisible()) {
      win.hide();
    }
  }

  function createCompanionWindow(companion) {
    const displays = screen.getAllDisplays();
    const bounds = getWindowBoundsForCompanion(companion, displays);
    companion.x = bounds.x;
    companion.y = bounds.y;
    companion.size = bounds.size;

    const win = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      transparent: true,
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      hasShadow: false,
      focusable: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    win.setAlwaysOnTop(true, 'screen-saver');
    try {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    } catch {
      // Optional on platforms that don't support all-workspaces pinning.
    }
    win.setIgnoreMouseEvents(true, { forward: true });

    const winId = win.id;
    windowsById.set(companion.id, win);
    windowIdToCompanionId.set(winId, companion.id);

    win.webContents.once('did-finish-load', () => {
      if (win.isDestroyed()) {
        return;
      }
      const current = companions.get(companion.id) || companion;
      win.webContents.send('companion:init', {
        ...current,
        poseCycleMs: currentPoseCycleMs,
      });
      if (current.visible) {
        win.showInactive();
      }
    });

    win.on('closed', () => {
      if (windowsById.get(companion.id) === win) {
        windowsById.delete(companion.id);
      }
      if (windowIdToCompanionId.get(winId) === companion.id) {
        windowIdToCompanionId.delete(winId);
      }
      const intentional = closingWindowIds.delete(winId);
      if (
        !intentional &&
        !shuttingDown &&
        !windowsById.has(companion.id) &&
        companions.has(companion.id)
      ) {
        companions.delete(companion.id);
        persistState();
        broadcastEvent({ type: 'closed', id: companion.id });
        broadcastEvent({ type: 'state-sync', companions: getCompanionsSnapshot() });
      }
    });

    win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
    return win;
  }

  function destroyCompanionWindow(id) {
    const win = windowsById.get(id);
    if (!win) {
      return;
    }
    windowsById.delete(id);
    windowIdToCompanionId.delete(win.id);
    if (!win.isDestroyed()) {
      closingWindowIds.add(win.id);
      win.destroy();
    }
  }

  function applyCompanionPatch(id, patch) {
    const companion = companions.get(id);
    if (!companion || !patch || typeof patch !== 'object') {
      return null;
    }

    if (typeof patch.name === 'string' && patch.name.trim()) {
      companion.name = patch.name.trim();
    }
    if (patch.asset && typeof patch.asset === 'object' && typeof patch.asset.type === 'string') {
      companion.asset = patch.asset;
    }
    if (patch.playMode === 'hover' || patch.playMode === 'always') {
      companion.playMode = patch.playMode;
    }
    if (typeof patch.muted === 'boolean') {
      companion.muted = patch.muted;
    }
    if (typeof patch.soundPreset === 'string' && VALID_SOUND_PRESETS.has(patch.soundPreset)) {
      companion.soundPreset = patch.soundPreset;
    }
    if (typeof patch.audioPath === 'string') {
      const trimmedAudio = patch.audioPath.trim();
      if (trimmedAudio) {
        companion.audioPath = trimmedAudio;
      } else {
        delete companion.audioPath;
        if (companion.asset && typeof companion.asset.audioPath === 'string') {
          companion.asset = { ...companion.asset };
          delete companion.asset.audioPath;
        }
        if (companion.soundPreset === 'custom') {
          companion.soundPreset = inferDefaultSoundPreset(companion.name, companion.asset);
        }
      }
    }
    if (typeof patch.visible === 'boolean') {
      companion.visible = patch.visible;
    }
    if (typeof patch.poseIndex === 'number' && Number.isFinite(patch.poseIndex) && patch.poseIndex >= 0) {
      companion.poseIndex = Math.floor(patch.poseIndex);
    }
    if (typeof patch.size === 'number' && Number.isFinite(patch.size)) {
      companion.size = clampSize(patch.size, companion.size);
    }
    if (typeof patch.x === 'number' && Number.isFinite(patch.x)) {
      companion.x = patch.x;
    }
    if (typeof patch.y === 'number' && Number.isFinite(patch.y)) {
      companion.y = patch.y;
    }

    const win = windowsById.get(id);
    if (win && !win.isDestroyed()) {
      syncWindowBoundsAndVisibility(win, companion);
      sendWindowUpdate(win, companion);
    } else {
      const bounds = getWindowBoundsForCompanion(companion, screen.getAllDisplays());
      companion.x = bounds.x;
      companion.y = bounds.y;
      companion.size = bounds.size;
    }

    persistState();
    broadcastEvent({ type: 'updated', companion: { ...companion } });
    broadcastEvent({ type: 'state-sync', companions: getCompanionsSnapshot() });
    return companion;
  }

  function removeCompanionById(id) {
    if (!companions.has(id)) {
      return false;
    }
    companions.delete(id);
    destroyCompanionWindow(id);
    persistState();
    broadcastEvent({ type: 'closed', id });
    broadcastEvent({ type: 'state-sync', companions: getCompanionsSnapshot() });
    return true;
  }

  function advanceCompanionPose(id) {
    const companion = companions.get(id);
    if (!companion) {
      return null;
    }
    const nextPoseIndex = isMultiPoseAemeath(companion)
      ? (companion.poseIndex + 1) % AEMEATH_POSES.length
      : companion.poseIndex + 1;
    return applyCompanionPatch(id, { poseIndex: nextPoseIndex });
  }

  function syncAllCompanions(rawList) {
    const displays = screen.getAllDisplays();
    const nextMap = new Map();

    for (const raw of rawList) {
      if (nextMap.size >= MAX_COMPANIONS) {
        break;
      }
      if (!isValidCompanionInput(raw)) {
        continue;
      }
      const normalized = normalizeCompanion(raw, displays);
      nextMap.set(normalized.id, normalized);
    }

    for (const existingId of Array.from(companions.keys())) {
      if (!nextMap.has(existingId)) {
        companions.delete(existingId);
        destroyCompanionWindow(existingId);
      }
    }

    for (const [id, nextCompanion] of nextMap.entries()) {
      const existed = companions.has(id);
      companions.set(id, nextCompanion);
      if (existed) {
        const win = windowsById.get(id);
        if (win && !win.isDestroyed()) {
          syncWindowBoundsAndVisibility(win, nextCompanion);
          sendWindowUpdate(win, nextCompanion);
        } else {
          createCompanionWindow(nextCompanion);
        }
      } else {
        createCompanionWindow(nextCompanion);
      }
    }

    persistState();
    broadcastEvent({ type: 'state-sync', companions: getCompanionsSnapshot() });
  }

  function collectAllowedAssetPaths() {
    const paths = [];
    for (const comp of companions.values()) {
      const asset = comp.asset;
      if (!asset) {
        continue;
      }
      for (const candidate of [asset.imageUrl, asset.spritesheetUrl, asset.audioPath, comp.audioPath]) {
        if (typeof candidate !== 'string' || !candidate.trim()) {
          continue;
        }
        const trimmed = candidate.trim();
        if (trimmed.toLowerCase().startsWith('file://')) {
          try {
            paths.push(fileURLToPath(trimmed));
          } catch {
            // Ignore malformed file URL.
          }
        } else if (path.isAbsolute(trimmed)) {
          paths.push(trimmed);
        }
      }
    }
    return paths;
  }

  function performShutdown() {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    if (idleController) {
      idleController.cancel();
    }
    startupLock.release();
    persistState();

    for (const client of Array.from(clients)) {
      try {
        client.close(1001, 'Overlay shutting down');
      } catch {
        // Ignore socket close error on shutdown.
      }
    }
    clients.clear();

    if (wss) {
      try {
        wss.close();
      } catch {
        // Ignore WS server close error.
      }
    }

    for (const id of Array.from(windowsById.keys())) {
      destroyCompanionWindow(id);
    }

    try {
      const currentSession = readLiveSession(sessionFile, () => true);
      if (currentSession && currentSession.pid === process.pid) {
        fs.unlinkSync(sessionFile);
      }
    } catch {
      // Ignore cleanup error on exit.
    }

    setTimeout(() => app.exit(0), 300).unref();
    app.quit();
  }

  // Re-clamp windows whenever displays change or monitors are disconnected.
  const handleDisplayChange = () => {
    const displays = screen.getAllDisplays();
    let changed = false;
    for (const companion of companions.values()) {
      const prevX = companion.x;
      const prevY = companion.y;
      const win = windowsById.get(companion.id);
      if (win && !win.isDestroyed()) {
        syncWindowBoundsAndVisibility(win, companion);
      } else {
        const bounds = getWindowBoundsForCompanion(companion, displays);
        companion.x = bounds.x;
        companion.y = bounds.y;
      }
      if (companion.x !== prevX || companion.y !== prevY) {
        changed = true;
      }
    }
    if (changed) {
      persistState();
      broadcastEvent({ type: 'state-sync', companions: getCompanionsSnapshot() });
    }
  };

  try {
    const existingSession = readLiveSession(sessionFile);
    if (existingSession && existingSession.pid !== process.pid) {
      shouldExitExisting = true;
    } else {
      if (args.restore) {
        // Restore saved companions before opening WS server so initial hello has canonical state.
        const savedCompanions = loadStateCompanions(stateFile, screen.getAllDisplays());
        for (const comp of savedCompanions) {
          companions.set(comp.id, comp);
        }
      }

      idleController = createIdleShutdownController(args.idleExitMs, () => {
        performShutdown();
      });

      // Start localhost-only WebSocket server on dynamic port 0.
      wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
      await new Promise((resolve, reject) => {
        const onListening = () => {
          wss.off('error', onStartupError);
          resolve();
        };
        const onStartupError = (err) => {
          wss.off('listening', onListening);
          reject(err);
        };
        wss.once('listening', onListening);
        wss.once('error', onStartupError);
      });

      wss.on('error', (err) => {
        console.error('[meme-companion-overlay] WebSocket server error:', err);
      });

      const addr = wss.address();
      sessionInfo = {
        port: addr.port,
        token,
        pid: process.pid,
        startedAt: new Date().toISOString(),
      };

      writeSessionFile(sessionFile, sessionInfo);
    }
  } catch (err) {
    if (wss) {
      try {
        wss.close();
      } catch {
        // Ignore close error on failed startup.
      }
    }
    throw err;
  } finally {
    startupLock.release();
  }

  if (shouldExitExisting) {
    app.exit(0);
    return;
  }

  screen.on('display-added', handleDisplayChange);
  screen.on('display-removed', handleDisplayChange);
  screen.on('display-metrics-changed', handleDisplayChange);

  // Register IPC handlers for renderer preload bridge.
  function resolveSenderCompanion(event) {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) {
      return null;
    }
    const id = windowIdToCompanionId.get(win.id);
    const companion = id ? companions.get(id) : null;
    if (!companion) {
      return null;
    }
    return { win, id, companion };
  }

  function updateCompanionPosition(ctx, coords) {
    if (!ctx || !coords || !Number.isFinite(coords.x) || !Number.isFinite(coords.y)) {
      return null;
    }
    const bounds = getWindowBoundsForCompanion(
      { ...ctx.companion, x: coords.x, y: coords.y },
      screen.getAllDisplays(),
    );
    ctx.companion.x = bounds.x;
    ctx.companion.y = bounds.y;
    ctx.win.setBounds({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    });
    return bounds;
  }

  ipcMain.on('companion:set-interactive', (event, interactive) => {
    const ctx = resolveSenderCompanion(event);
    if (!ctx) {
      return;
    }
    if (interactive) {
      ctx.win.setIgnoreMouseEvents(false);
    } else {
      ctx.win.setIgnoreMouseEvents(true, { forward: true });
    }
  });

  ipcMain.on('companion:set-position', (event, coords) => {
    const ctx = resolveSenderCompanion(event);
    updateCompanionPosition(ctx, coords);
  });

  ipcMain.on('companion:set-size', (event, rawSize) => {
    const ctx = resolveSenderCompanion(event);
    if (!ctx || typeof rawSize !== 'number' || !Number.isFinite(rawSize)) {
      return;
    }
    const nextSize = clampSize(rawSize, ctx.companion.size);
    if (nextSize === ctx.companion.size) {
      return;
    }
    ctx.companion.size = nextSize;
    syncWindowBoundsAndVisibility(ctx.win, ctx.companion);
  });

  ipcMain.on('companion:report-moved', (event, coords) => {
    const ctx = resolveSenderCompanion(event);
    const bounds = updateCompanionPosition(ctx, coords);
    if (!bounds) {
      return;
    }
    persistState();
    broadcastEvent({ type: 'moved', id: ctx.id, x: bounds.x, y: bounds.y });
    broadcastEvent({ type: 'state-sync', companions: getCompanionsSnapshot() });
  });

  ipcMain.on('companion:report-updated', (event, patch) => {
    const ctx = resolveSenderCompanion(event);
    if (!ctx || !patch || typeof patch !== 'object') {
      return;
    }
    // Renderers may update playback/geometry controls, not overwrite asset sources.
    const safePatch = {};
    for (const key of ['playMode', 'muted', 'soundPreset', 'poseIndex', 'size', 'visible', 'x', 'y']) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) {
        safePatch[key] = patch[key];
      }
    }
    applyCompanionPatch(ctx.id, safePatch);
  });

  ipcMain.on('companion:open-context-menu', (event) => {
    const ctx = resolveSenderCompanion(event);
    if (!ctx) {
      return;
    }
    const { win, id, companion } = ctx;
    const template = [];

    if (isMultiPoseAemeath(companion)) {
      template.push(
        {
          label: 'Next Pose',
          click: () => advanceCompanionPose(id),
        },
        { type: 'separator' },
      );
    }

    template.push(
      {
        label: 'Play Mode',
        submenu: [
          {
            label: 'Hover to Play',
            type: 'radio',
            checked: companion.playMode === 'hover',
            click: () => applyCompanionPatch(id, { playMode: 'hover' }),
          },
          {
            label: 'Always Play',
            type: 'radio',
            checked: companion.playMode === 'always',
            click: () => applyCompanionPatch(id, { playMode: 'always' }),
          },
        ],
      },
      {
        label: 'Size',
        submenu: [
          {
            label: 'Small (120px)',
            type: 'radio',
            checked: companion.size === SIZE_PX.small,
            click: () => applyCompanionPatch(id, { size: SIZE_PX.small }),
          },
          {
            label: 'Medium (180px)',
            type: 'radio',
            checked: companion.size === SIZE_PX.medium,
            click: () => applyCompanionPatch(id, { size: SIZE_PX.medium }),
          },
          {
            label: 'Large (240px)',
            type: 'radio',
            checked: companion.size === SIZE_PX.large,
            click: () => applyCompanionPatch(id, { size: SIZE_PX.large }),
          },
        ],
      },
      {
        label: companion.muted ? 'Unmute Sound' : 'Mute Sound',
        click: () => applyCompanionPatch(id, { muted: !companion.muted }),
      },
      {
        label: 'Sound Effect',
        submenu: [
          ...SOUND_PRESETS.filter((preset) => preset.id !== 'custom').map((preset) => ({
            label: preset.label,
            type: 'radio',
            checked: (companion.soundPreset || 'lalala') === preset.id,
            click: () => applyCompanionPatch(id, { soundPreset: preset.id, muted: false }),
          })),
          ...(companion.audioPath || (companion.asset && companion.asset.audioPath)
            ? [
                {
                  label: 'Custom Audio 🎵',
                  type: 'radio',
                  checked: companion.soundPreset === 'custom',
                  click: () => applyCompanionPatch(id, { soundPreset: 'custom', muted: false }),
                },
              ]
            : []),
          { type: 'separator' },
          {
            label: 'Attach Custom Sound (.mp3 / .wav)...',
            click: () => {
              void dialog
                .showOpenDialog({
                  title: 'Attach Custom Sound Effect (.mp3, .wav, .ogg, .m4a)',
                  properties: ['openFile'],
                  filters: [{ name: 'Audio Files', extensions: ['mp3', 'wav', 'ogg', 'm4a'] }],
                })
                .then((res) => {
                  if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
                    return;
                  }
                  const srcPath = res.filePaths[0];
                  const customDir = stateFile
                    ? path.join(path.dirname(stateFile), 'custom')
                    : path.join(app.getPath('userData'), 'custom');
                  fs.mkdirSync(customDir, { recursive: true });
                  const ext = path.extname(srcPath).toLowerCase() || '.mp3';
                  const safeBase = path
                    .basename(srcPath, ext)
                    .replace(/[^a-zA-Z0-9._-]+/g, '-')
                    .slice(0, 40) || 'sound';
                  const destPath = path.join(
                    customDir,
                    `companion-audio-${safeBase}-${Date.now().toString(36)}${ext}`,
                  );
                  fs.copyFileSync(srcPath, destPath);
                  applyCompanionPatch(id, {
                    audioPath: destPath,
                    soundPreset: 'custom',
                    muted: false,
                  });
                })
                .catch(() => {
                  // Ignore file picker cancellation or copy error.
                });
            },
          },
          ...(companion.audioPath || (companion.asset && companion.asset.audioPath)
            ? [
                {
                  label: 'Clear Custom Sound',
                  click: () => applyCompanionPatch(id, { audioPath: '' }),
                },
              ]
            : []),
        ],
      },
      { type: 'separator' },
      {
        label: 'Open Gallery in VS Code',
        click: () => broadcastEvent({ type: 'open-gallery' }),
      },
      {
        label: 'Hide Companion',
        click: () => applyCompanionPatch(id, { visible: false }),
      },
      {
        label: 'Remove Companion',
        click: () => removeCompanionById(id),
      },
    );

    const menu = Menu.buildFromTemplate(template);
    menu.popup({ window: win });
  });

  ipcMain.handle('companion:fetch-image-data-url', async (event, rawUrl) => {
    const ctx = resolveSenderCompanion(event);
    if (!ctx) {
      return { ok: false, error: 'Unauthorized IPC sender' };
    }
    return fetchMediaDataUrl(rawUrl, {
      cache: mediaCache,
      allowedDirs: [
        path.join(path.dirname(stateFile), 'custom'),
        path.join(__dirname, 'renderer'),
      ],
      allowedPaths: collectAllowedAssetPaths(),
    });
  });

  ipcMain.handle('companion:fetch-json', async (event, rawUrl) => {
    const ctx = resolveSenderCompanion(event);
    if (!ctx) {
      return { ok: false, error: 'Unauthorized IPC sender' };
    }
    return fetchJsonWithLimit(rawUrl, {
      maxBytes: MAX_JSON_BYTES,
      timeoutMs: 8000,
    });
  });

  ipcMain.on('companion:open-gallery', (event) => {
    const ctx = resolveSenderCompanion(event);
    if (!ctx) {
      return;
    }
    broadcastEvent({ type: 'open-gallery' });
  });

  // Create windows for any saved companions on disk.
  for (const comp of companions.values()) {
    createCompanionWindow(comp);
  }

  wss.on('connection', (ws, req) => {
    let onSocketError = () => {};
    ws.on('error', (err) => {
      onSocketError(err);
    });

    let providedToken = '';
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      providedToken = reqUrl.searchParams.get('token') || '';
    } catch {
      providedToken = '';
    }

    if (!timingSafeTokenMatch(providedToken, token)) {
      ws.close(4401, 'Unauthorized');
      setTimeout(() => {
        try {
          ws.terminate();
        } catch {
          // Ignore terminate error.
        }
      }, 1000).unref();
      return;
    }

    clients.add(ws);
    idleController.onClientConnected();

    sendWsMessage(ws, {
      type: 'hello',
      session: sessionInfo,
      companions: getCompanionsSnapshot(),
      poseCycleMs: currentPoseCycleMs,
    });

    const handleDisconnect = () => {
      if (clients.delete(ws)) {
        idleController.onClientDisconnected();
      }
    };

    onSocketError = handleDisconnect;
    ws.on('close', handleDisconnect);

    ws.on('message', (rawMessage) => {
      let cmd;
      try {
        cmd = JSON.parse(rawMessage.toString('utf8'));
      } catch {
        sendWsMessage(ws, { type: 'error', code: 'BAD_JSON', message: 'Invalid JSON command' });
        return;
      }

      if (!cmd || typeof cmd !== 'object' || typeof cmd.type !== 'string') {
        sendWsMessage(ws, { type: 'error', code: 'BAD_COMMAND', message: 'Missing command type' });
        return;
      }

      switch (cmd.type) {
        case 'sync-all': {
          if (!Array.isArray(cmd.companions)) {
            sendWsMessage(ws, {
              type: 'error',
              code: 'BAD_COMMAND',
              message: 'sync-all requires companions array',
            });
            return;
          }
          syncAllCompanions(cmd.companions);
          break;
        }
        case 'spawn': {
          if (!isValidCompanionInput(cmd.companion)) {
            sendWsMessage(ws, {
              type: 'error',
              code: 'BAD_COMMAND',
              message: 'spawn requires valid companion object',
            });
            return;
          }
          const normalized = normalizeCompanion(cmd.companion, screen.getAllDisplays());
          if (companions.has(normalized.id)) {
            applyCompanionPatch(normalized.id, normalized);
            return;
          }
          if (companions.size >= MAX_COMPANIONS) {
            sendWsMessage(ws, {
              type: 'error',
              code: 'MAX_COMPANIONS',
              message: `Maximum of ${MAX_COMPANIONS} floating companions reached`,
            });
            return;
          }
          companions.set(normalized.id, normalized);
          createCompanionWindow(normalized);
          persistState();
          broadcastEvent({ type: 'state-sync', companions: getCompanionsSnapshot() });
          break;
        }
        case 'update': {
          if (typeof cmd.id !== 'string' || !cmd.patch || typeof cmd.patch !== 'object') {
            sendWsMessage(ws, {
              type: 'error',
              code: 'BAD_COMMAND',
              message: 'update requires id and patch',
            });
            return;
          }
          if (!companions.has(cmd.id)) {
            sendWsMessage(ws, {
              type: 'error',
              code: 'NOT_FOUND',
              message: `Companion "${cmd.id}" not found`,
            });
            return;
          }
          applyCompanionPatch(cmd.id, cmd.patch);
          break;
        }
        case 'remove': {
          if (typeof cmd.id !== 'string') {
            sendWsMessage(ws, {
              type: 'error',
              code: 'BAD_COMMAND',
              message: 'remove requires id',
            });
            return;
          }
          removeCompanionById(cmd.id);
          break;
        }
        case 'next-pose': {
          if (typeof cmd.id !== 'string' || !companions.has(cmd.id)) {
            sendWsMessage(ws, {
              type: 'error',
              code: 'NOT_FOUND',
              message: `Companion "${cmd.id || ''}" not found`,
            });
            return;
          }
          advanceCompanionPose(cmd.id);
          break;
        }
        case 'set-all-visibility': {
          const visible = Boolean(cmd.visible);
          for (const companion of companions.values()) {
            companion.visible = visible;
            const win = windowsById.get(companion.id);
            if (win && !win.isDestroyed()) {
              syncWindowBoundsAndVisibility(win, companion);
              sendWindowUpdate(win, companion);
            }
          }
          persistState();
          broadcastEvent({ type: 'state-sync', companions: getCompanionsSnapshot() });
          break;
        }
        case 'set-config': {
          if (typeof cmd.poseCycleMs === 'number' && Number.isFinite(cmd.poseCycleMs)) {
            const nextCycleMs = clampPoseCycleMs(cmd.poseCycleMs, currentPoseCycleMs);
            if (nextCycleMs !== currentPoseCycleMs) {
              currentPoseCycleMs = nextCycleMs;
              for (const [compId, win] of windowsById.entries()) {
                const comp = companions.get(compId);
                if (comp) {
                  sendWindowUpdate(win, comp);
                }
              }
            }
          }
          break;
        }
        case 'shutdown': {
          performShutdown();
          break;
        }
        default: {
          sendWsMessage(ws, {
            type: 'error',
            code: 'UNKNOWN_COMMAND',
            message: `Unknown command type "${cmd.type}"`,
          });
        }
      }
    });
  });

  process.on('SIGINT', performShutdown);
  process.on('SIGTERM', performShutdown);
}

app.whenReady().then(bootstrapOverlay).catch((err) => {
  console.error('[meme-companion-overlay] Fatal startup error:', err);
  app.exit(1);
});
