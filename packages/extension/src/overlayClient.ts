import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import WebSocket from 'ws';
import {
  MAX_COMPANIONS,
  type BridgeCommand,
  type BridgeEvent,
  type CompanionInstance,
  type SessionInfo,
} from '@meme-companion/shared';
import {
  resolveOverlayRuntime,
  type OverlayRuntimeResolution,
} from './overlayDiscovery';
import { syncBundledOverlayCode } from './overlayInstaller';
import type { StateStore } from './stateStore';

export type OverlayConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'missing-runtime'
  | 'error';

export interface OverlayStatus {
  state: OverlayConnectionState;
  message?: string;
  overlayDir?: string;
  pid?: number;
}

export interface OverlayClientOptions {
  extensionPath: string;
  stateStore: StateStore;
  getConfiguredOverlayPath: () => string;
  getPoseCycleMs?: () => number;
  getAutoRestore?: () => boolean;
  spawnImpl?: typeof spawn;
  resolveRuntimeImpl?: typeof resolveOverlayRuntime;
  spawnTimeoutMs?: number;
  pollIntervalMs?: number;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && (err as NodeJS.ErrnoException).code === 'EPERM');
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function removeFileQuietly(filePath: string): void {
  try {
    fs.unlinkSync(filePath);
  } catch {
    // Ignore cleanup error for already-deleted files.
  }
}

/**
 * Manages discovery, singleton launch, and authenticated localhost WebSocket sync
 * with the floating `@meme-companion/overlay` runtime.
 */
export class OverlayClient extends EventEmitter {
  private readonly extensionPath: string;
  private readonly stateStore: StateStore;
  private readonly getConfiguredOverlayPath: () => string;
  private readonly getPoseCycleMs: () => number;
  private readonly getAutoRestore: () => boolean;
  private readonly spawnImpl: typeof spawn;
  private readonly resolveRuntimeImpl: typeof resolveOverlayRuntime;
  private readonly spawnTimeoutMs: number;
  private readonly pollIntervalMs: number;

  private ws: WebSocket | null = null;
  private tryConnectInFlight: Promise<boolean> | null = null;
  private connectInFlight: Promise<boolean> | null = null;
  private pendingRestoreOnConnect = false;
  private readonly pendingSockets = new Set<WebSocket>();
  private companions: CompanionInstance[];
  private status: OverlayStatus;
  private disposed = false;

  constructor(options: OverlayClientOptions) {
    super();
    this.extensionPath = options.extensionPath;
    this.stateStore = options.stateStore;
    this.getConfiguredOverlayPath = options.getConfiguredOverlayPath;
    this.getPoseCycleMs = options.getPoseCycleMs ?? (() => 2500);
    this.getAutoRestore = options.getAutoRestore ?? (() => true);
    this.spawnImpl = options.spawnImpl ?? spawn;
    this.resolveRuntimeImpl = options.resolveRuntimeImpl ?? resolveOverlayRuntime;
    this.spawnTimeoutMs = options.spawnTimeoutMs ?? 10_000;
    this.pollIntervalMs = options.pollIntervalMs ?? 120;
    this.companions = this.getAutoRestore() ? this.stateStore.loadState().companions : [];
    this.status = { state: 'disconnected' };
    this.refreshRuntimeStatus();
  }

  getStatus(): OverlayStatus {
    return { ...this.status };
  }

  getCompanions(): CompanionInstance[] {
    return this.companions.map((comp) => ({ ...comp }));
  }

  getSavedCompanions(): CompanionInstance[] {
    return this.stateStore.loadState().companions;
  }

  syncOfflineCompanions(): void {
    if (this.isConnected()) {
      return;
    }
    this.companions = this.getAutoRestore() ? this.stateStore.loadState().companions : [];
    this.emit('state-sync', this.getCompanions());
  }

  async setConfig(config: { poseCycleMs?: number }): Promise<boolean> {
    if (!this.isConnected()) {
      return false;
    }
    if (typeof config.poseCycleMs !== 'number' || !Number.isFinite(config.poseCycleMs)) {
      return false;
    }
    const poseCycleMs = Math.max(500, Math.min(30000, Math.round(config.poseCycleMs)));
    return this.sendRaw({ type: 'set-config', poseCycleMs });
  }

  isConnected(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  checkRuntimeAvailability(): OverlayRuntimeResolution {
    return this.resolveRuntimeImpl({
      configuredPath: this.getConfiguredOverlayPath(),
      extensionPath: this.extensionPath,
      managedRuntimeDir: this.stateStore.getManagedOverlayDir(),
    });
  }

  refreshRuntimeStatus(): OverlayStatus {
    if (this.isConnected()) {
      return this.getStatus();
    }
    const runtime = this.checkRuntimeAvailability();
    if (!runtime.ok) {
      this.setStatus({ state: 'missing-runtime', message: runtime.reason });
    } else if (this.status.state === 'missing-runtime') {
      this.setStatus({ state: 'disconnected', overlayDir: runtime.overlayDir });
    }
    return this.getStatus();
  }

  private setStatus(next: OverlayStatus): void {
    this.status = next;
    this.emit('status', this.getStatus());
  }

  private readLiveSession(): SessionInfo | null {
    const sessionPath = this.stateStore.getSessionFilePath();
    if (!fs.existsSync(sessionPath)) {
      return null;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
    } catch {
      removeFileQuietly(sessionPath);
      return null;
    }

    const obj = parsed as Partial<SessionInfo> | null;
    const valid = Boolean(
      obj &&
        typeof obj === 'object' &&
        !Array.isArray(obj) &&
        typeof obj.port === 'number' &&
        Number.isInteger(obj.port) &&
        obj.port > 0 &&
        obj.port <= 65535 &&
        typeof obj.token === 'string' &&
        obj.token.length > 0 &&
        typeof obj.pid === 'number' &&
        Number.isInteger(obj.pid) &&
        obj.pid > 0,
    );

    if (!valid || !obj || !isPidAlive(obj.pid as number)) {
      removeFileQuietly(sessionPath);
      return null;
    }

    return {
      port: obj.port as number,
      token: obj.token as string,
      pid: obj.pid as number,
      startedAt: typeof obj.startedAt === 'string' ? obj.startedAt : '',
    };
  }

  private handleBridgeEvent(event: BridgeEvent): void {
    switch (event.type) {
      case 'hello':
      case 'state-sync': {
        this.companions = Array.isArray(event.companions) ? event.companions : [];
        this.emit('state-sync', this.getCompanions());
        break;
      }
      case 'moved': {
        const target = this.companions.find((c) => c.id === event.id);
        if (target) {
          target.x = event.x;
          target.y = event.y;
          this.emit('state-sync', this.getCompanions());
        }
        break;
      }
      case 'updated': {
        const idx = this.companions.findIndex((c) => c.id === event.companion.id);
        if (idx >= 0) {
          this.companions[idx] = event.companion;
        } else {
          this.companions.push(event.companion);
        }
        this.emit('state-sync', this.getCompanions());
        break;
      }
      case 'closed': {
        this.companions = this.companions.filter((c) => c.id !== event.id);
        this.emit('state-sync', this.getCompanions());
        break;
      }
      case 'open-gallery': {
        this.emit('open-gallery');
        break;
      }
      case 'error': {
        this.emit('overlay-error', event.message);
        break;
      }
    }
  }

  private closeOrTerminateSocket(
    socket: WebSocket,
    reason: string,
    forceTerminate = false,
  ): void {
    try {
      if (!forceTerminate && socket.readyState === WebSocket.OPEN) {
        socket.close(1000, reason);
      } else {
        socket.terminate();
      }
    } catch {
      try {
        socket.terminate();
      } catch {
        // Ignore socket cleanup errors.
      }
    }
  }

  private connectToSession(session: SessionInfo, overlayDir?: string): Promise<boolean> {
    if (this.disposed) {
      return Promise.resolve(false);
    }

    return new Promise((resolve) => {
      const wsUrl = `ws://127.0.0.1:${session.port}?token=${encodeURIComponent(session.token)}`;
      const socket = new WebSocket(wsUrl);
      this.pendingSockets.add(socket);
      let settled = false;

      const finish = (ok: boolean): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timeoutId);
        this.pendingSockets.delete(socket);
        resolve(ok);
      };

      const timeoutId = setTimeout(() => {
        this.closeOrTerminateSocket(socket, 'Handshake timeout', true);
        finish(false);
      }, 4000);

      socket.on('message', (raw) => {
        let parsed: BridgeEvent;
        try {
          parsed = JSON.parse(raw.toString('utf8')) as BridgeEvent;
        } catch {
          return;
        }

        if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') {
          return;
        }

        if (!settled && parsed.type === 'hello') {
          if (this.disposed) {
            this.closeOrTerminateSocket(socket, 'Disposed during handshake', true);
            finish(false);
            return;
          }
          if (this.ws && this.ws !== socket) {
            this.closeOrTerminateSocket(this.ws, 'Replaced by newer overlay connection');
            this.ws = null;
          }
          this.ws = socket;
          this.setStatus({
            state: 'connected',
            pid: session.pid,
            overlayDir,
          });
          this.handleBridgeEvent(parsed);
          try {
            socket.send(
              JSON.stringify({
                type: 'set-config',
                poseCycleMs: this.getPoseCycleMs(),
              } satisfies BridgeCommand),
            );
          } catch {
            // Ignore transient write error if socket closes immediately after hello.
          }
          finish(true);
          return;
        }

        this.handleBridgeEvent(parsed);
      });

      socket.once('open', () => {
        if (this.disposed) {
          this.closeOrTerminateSocket(socket, 'Disposed during handshake', true);
          finish(false);
        }
      });

      socket.on('error', () => {
        if (!settled) {
          finish(false);
        }
      });

      socket.once('close', () => {
        this.pendingSockets.delete(socket);
        if (this.ws === socket) {
          this.ws = null;
          if (!this.disposed) {
            this.companions = this.getAutoRestore() ? this.stateStore.loadState().companions : [];
            this.refreshRuntimeStatus();
            if (this.status.state === 'connected') {
              this.setStatus({ state: 'disconnected', overlayDir });
            }
            this.emit('state-sync', this.getCompanions());
          }
        }
        if (!settled) {
          finish(false);
        }
      });
    });
  }

  private async tryConnectExistingInternal(): Promise<boolean> {
    if (this.disposed) {
      return false;
    }
    const session = this.readLiveSession();
    if (!session) {
      this.companions = this.getAutoRestore() ? this.stateStore.loadState().companions : [];
      this.refreshRuntimeStatus();
      return false;
    }

    const runtime = this.checkRuntimeAvailability();
    const connected = await this.connectToSession(
      session,
      runtime.ok ? runtime.overlayDir : undefined,
    );
    if (!connected && !this.disposed) {
      this.refreshRuntimeStatus();
    }
    return connected;
  }

  async tryConnectExisting(): Promise<boolean> {
    if (this.disposed) {
      return false;
    }
    if (this.isConnected()) {
      return true;
    }
    if (this.connectInFlight) {
      return this.connectInFlight;
    }
    if (this.tryConnectInFlight) {
      return this.tryConnectInFlight;
    }

    this.tryConnectInFlight = this.tryConnectExistingInternal().finally(() => {
      this.tryConnectInFlight = null;
    });
    return this.tryConnectInFlight;
  }

  async ensureConnected(options?: { restore?: boolean }): Promise<boolean> {
    if (this.disposed) {
      return false;
    }
    if (options?.restore) {
      this.pendingRestoreOnConnect = true;
    }
    if (this.isConnected()) {
      return true;
    }
    if (this.connectInFlight) {
      return this.connectInFlight;
    }

    this.connectInFlight = this.connectOrSpawnInternal().finally(() => {
      this.connectInFlight = null;
      this.pendingRestoreOnConnect = false;
    });
    return this.connectInFlight;
  }

  private async connectOrSpawnInternal(): Promise<boolean> {
    if (this.tryConnectInFlight) {
      const joined = await this.tryConnectInFlight;
      if (joined) {
        return !this.disposed;
      }
      if (this.disposed) {
        return false;
      }
    }

    const existingSession = this.readLiveSession();
    if (existingSession) {
      const runtime = this.checkRuntimeAvailability();
      const connected = await this.connectToSession(
        existingSession,
        runtime.ok ? runtime.overlayDir : undefined,
      );
      if (connected) {
        return true;
      }
    }

    if (this.disposed) {
      return false;
    }

    const runtime = this.checkRuntimeAvailability();
    if (!runtime.ok) {
      this.setStatus({ state: 'missing-runtime', message: runtime.reason });
      return false;
    }

    if (runtime.source === 'managed') {
      try {
        syncBundledOverlayCode(this.extensionPath, this.stateStore.getManagedOverlayDir());
      } catch {
        // Proceed with existing managed files if sync fails.
      }
    }

    this.setStatus({ state: 'connecting', overlayDir: runtime.overlayDir });

    const shouldRestore = this.pendingRestoreOnConnect || this.getAutoRestore();
    const args = [
      runtime.entryScript,
      '--session-file',
      this.stateStore.getSessionFilePath(),
      '--state-file',
      this.stateStore.getStateFilePath(),
      '--pose-cycle-ms',
      String(this.getPoseCycleMs()),
    ];
    if (!shouldRestore) {
      args.push('--no-restore');
    }

    const spawnState: {
      error: Error | null;
      exitCode: number | null;
      exited: boolean;
    } = {
      error: null,
      exitCode: null,
      exited: false,
    };

    const spawnEnv: NodeJS.ProcessEnv = { ...process.env };
    delete spawnEnv.ELECTRON_RUN_AS_NODE;

    const useShell = process.platform === 'win32' && runtime.electronBin.toLowerCase().endsWith('.cmd');
    const child = this.spawnImpl(runtime.electronBin, args, {
      cwd: runtime.overlayDir,
      env: spawnEnv,
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
      shell: useShell,
    });

    child.once('error', (err) => {
      spawnState.error = err;
    });
    child.once('exit', (code) => {
      spawnState.exited = true;
      spawnState.exitCode = code;
    });
    child.unref();

    const deadline = Date.now() + this.spawnTimeoutMs;
    while (Date.now() < deadline && !this.disposed) {
      if (spawnState.error) {
        this.setStatus({
          state: 'error',
          overlayDir: runtime.overlayDir,
          message: `Failed to launch overlay: ${spawnState.error.message}`,
        });
        return false;
      }

      const session = this.readLiveSession();
      if (session) {
        const connected = await this.connectToSession(session, runtime.overlayDir);
        if (connected) {
          return true;
        }
      }

      // Exit code 0 means a sibling overlay won the startup lock; keep polling until deadline.
      if (spawnState.exited && spawnState.exitCode !== 0) {
        const fallbackSession = this.readLiveSession();
        if (fallbackSession) {
          const connected = await this.connectToSession(fallbackSession, runtime.overlayDir);
          if (connected) {
            return true;
          }
        }
        break;
      }

      await sleep(this.pollIntervalMs);
    }

    if (this.disposed) {
      return false;
    }

    this.setStatus({
      state: 'error',
      overlayDir: runtime.overlayDir,
      message: 'Overlay runtime did not respond in time.',
    });
    return false;
  }

  private sendRaw(cmd: BridgeCommand): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(JSON.stringify(cmd));
    return true;
  }

  async spawnCompanion(
    companion: CompanionInstance,
  ): Promise<{ ok: boolean; reason?: string }> {
    const existing = this.companions.some((c) => c.id === companion.id);
    if (!existing && this.companions.length >= MAX_COMPANIONS) {
      return {
        ok: false,
        reason: `Maximum of ${MAX_COMPANIONS} floating companions reached. Remove one before adding another.`,
      };
    }

    const connected = await this.ensureConnected();
    if (!connected) {
      return {
        ok: false,
        reason: this.status.message || 'Overlay runtime is not connected.',
      };
    }

    if (!this.sendRaw({ type: 'spawn', companion })) {
      return { ok: false, reason: 'Failed to send spawn command to overlay.' };
    }
    return { ok: true };
  }

  async updateCompanion(
    id: string,
    patch: Partial<Omit<CompanionInstance, 'id'>>,
  ): Promise<boolean> {
    if (this.isConnected()) {
      return this.sendRaw({ type: 'update', id, patch });
    }
    const nextState = this.stateStore.updateCompanion(id, patch);
    this.companions = this.getAutoRestore() ? nextState.companions : [];
    this.emit('state-sync', this.getCompanions());
    return true;
  }

  async removeCompanion(id: string): Promise<boolean> {
    if (this.isConnected()) {
      return this.sendRaw({ type: 'remove', id });
    }
    const nextState = this.stateStore.removeCompanion(id);
    this.companions = this.getAutoRestore() ? nextState.companions : [];
    this.emit('state-sync', this.getCompanions());
    return true;
  }

  async nextPose(id: string): Promise<boolean> {
    if (this.isConnected()) {
      return this.sendRaw({ type: 'next-pose', id });
    }
    const connected = await this.ensureConnected();
    if (!connected) {
      return false;
    }
    return this.sendRaw({ type: 'next-pose', id });
  }

  async restoreOverlay(forceVisible = false): Promise<boolean> {
    const savedState = this.stateStore.loadState();
    if (savedState.companions.length === 0 && !this.isConnected()) {
      return false;
    }

    if (this.isConnected()) {
      if (forceVisible) {
        return this.setAllVisibility(true);
      }
      return true;
    }

    let targetCompanions = savedState.companions;
    if (forceVisible) {
      targetCompanions = savedState.companions.map((comp) => ({
        ...comp,
        visible: true,
      }));
      this.stateStore.saveState({
        ...savedState,
        companions: targetCompanions,
      });
    }

    const connected = await this.ensureConnected({ restore: true });
    if (!connected) {
      return false;
    }

    if (this.companions.length === 0 && targetCompanions.length > 0) {
      this.sendRaw({ type: 'sync-all', companions: targetCompanions });
    } else if (forceVisible && this.companions.some((c) => !c.visible)) {
      this.sendRaw({ type: 'set-all-visibility', visible: true });
    }
    return true;
  }

  async setAllVisibility(visible: boolean): Promise<boolean> {
    if (this.isConnected()) {
      return this.sendRaw({ type: 'set-all-visibility', visible });
    }
    if (visible) {
      return this.restoreOverlay(true);
    }
    const state = this.stateStore.loadState();
    for (const comp of state.companions) {
      comp.visible = false;
    }
    this.stateStore.saveState(state);
    this.companions = this.getAutoRestore() ? state.companions : [];
    this.emit('state-sync', this.getCompanions());
    return true;
  }

  async shutdownOverlay(): Promise<void> {
    if (!this.isConnected()) {
      await this.tryConnectExisting();
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendRaw({ type: 'shutdown' });
      try {
        this.ws.close(1000, 'Stopped by user');
      } catch {
        // Ignore close error on shutdown.
      }
      this.ws = null;
    }
    this.companions = this.getAutoRestore() ? this.stateStore.loadState().companions : [];
    this.refreshRuntimeStatus();
    if (this.status.state !== 'missing-runtime') {
      this.setStatus({ state: 'disconnected', overlayDir: this.status.overlayDir });
    }
    this.emit('state-sync', this.getCompanions());
  }

  dispose(): void {
    this.disposed = true;
    for (const pending of Array.from(this.pendingSockets)) {
      this.closeOrTerminateSocket(pending, 'VS Code window closed during handshake', true);
    }
    this.pendingSockets.clear();
    if (this.ws) {
      this.closeOrTerminateSocket(this.ws, 'VS Code window closed');
      this.ws = null;
    }
    this.removeAllListeners();
  }
}
