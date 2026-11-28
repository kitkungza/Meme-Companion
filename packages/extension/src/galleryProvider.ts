import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  BUILTIN_CATALOG,
  MAX_COMPANIONS,
  SEVEN_TV_PRESET_TAGS,
  SOUND_PRESETS,
  VALID_SOUND_PRESETS,
  createDefaultCompanion,
  fetchCodexPets,
  filterCodexPets,
  resolveCustomMediaUrl,
  searchSevenTvEmotes,
  type CatalogItem,
  type CompanionInstance,
  type SoundPresetId,
} from '@meme-companion/shared';
import type { OverlayClient, OverlayStatus } from './overlayClient';
import { installManagedOverlayRuntime } from './overlayInstaller';
import type { StateStore } from './stateStore';

export const GALLERY_VIEW_ID = 'memeCompanion.galleryView';

export interface CuratedSiteLink {
  id: string;
  name: string;
  url: string;
  description: string;
}

export const CURATED_SITE_LINKS: readonly CuratedSiteLink[] = [
  {
    id: '7tv',
    name: '7TV Emotes',
    url: 'https://7tv.app/emotes',
    description: 'Animated meme & anime emotes — paste any 7tv.app/emotes/... link or search in the 7TV tab.',
  },
  {
    id: 'codex-pet',
    name: 'Codex Pet Gallery',
    url: 'https://codex-pet.org',
    description: '1,270+ pixel & chibi desktop pets (Aemeath, Doro, Miyabi, Frieren, Miku, and more).',
  },
  {
    id: 'shimejis',
    name: 'Shimejis.xyz',
    url: 'https://shimejis.xyz',
    description: 'Browse shimeji character packs, save any GIF/PNG frame locally, and import below.',
  },
  {
    id: 'tenor',
    name: 'Tenor GIFs',
    url: 'https://tenor.com',
    description: 'Search GIFs — right-click a GIF, choose "Copy Image Address", and paste the URL below.',
  },
  {
    id: 'giphy',
    name: 'GIPHY',
    url: 'https://giphy.com',
    description: 'Find transparent stickers & meme GIFs — paste direct image URL or import saved file.',
  },
];

interface IncomingWebviewMessage {
  type?: unknown;
  item?: unknown;
  id?: unknown;
  patch?: unknown;
  visible?: unknown;
  query?: unknown;
  tag?: unknown;
  forceRefresh?: unknown;
  url?: unknown;
  caption?: unknown;
  audioPath?: unknown;
  imagePath?: unknown;
  name?: unknown;
  summonImmediately?: unknown;
}

function getNonce(): string {
  return crypto.randomBytes(16).toString('hex');
}

function computeStaggeredPosition(existing: CompanionInstance[]): { x: number; y: number } {
  for (let slot = 0; slot < MAX_COMPANIONS; slot += 1) {
    const candidateX = 110 + (slot % 4) * 64;
    const candidateY = 110 + Math.floor(slot / 4) * 72 + (slot % 4) * 28;
    const collides = existing.some(
      (c) => Math.abs(c.x - candidateX) < 36 && Math.abs(c.y - candidateY) < 36,
    );
    if (!collides) {
      return { x: candidateX, y: candidateY };
    }
  }
  return { x: 140, y: 140 };
}

function sanitizeOverlayPatch(
  raw: unknown,
  customAssetsDir?: string,
): Partial<Omit<CompanionInstance, 'id'>> {
  if (!raw || typeof raw !== 'object') {
    return {};
  }
  const obj = raw as Record<string, unknown>;
  const patch: Partial<Omit<CompanionInstance, 'id'>> = {};
  if (obj.playMode === 'hover' || obj.playMode === 'always') {
    patch.playMode = obj.playMode;
  }
  if (typeof obj.muted === 'boolean') {
    patch.muted = obj.muted;
  }
  if (typeof obj.soundPreset === 'string' && VALID_SOUND_PRESETS.has(obj.soundPreset as SoundPresetId)) {
    patch.soundPreset = obj.soundPreset as SoundPresetId;
  }
  if (typeof obj.audioPath === 'string') {
    const trimmed = obj.audioPath.trim();
    if (trimmed === '') {
      patch.audioPath = '';
    } else if (customAssetsDir) {
      const resolvedDir = path.resolve(customAssetsDir);
      const resolvedFile = path.resolve(trimmed);
      const rel = path.relative(
        process.platform === 'win32' ? resolvedDir.toLowerCase() : resolvedDir,
        process.platform === 'win32' ? resolvedFile.toLowerCase() : resolvedFile,
      );
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        patch.audioPath = resolvedFile;
      }
    }
  }
  if (typeof obj.visible === 'boolean') {
    patch.visible = obj.visible;
  }
  if (typeof obj.size === 'number' && Number.isFinite(obj.size)) {
    patch.size = obj.size;
  }
  if (typeof obj.poseIndex === 'number' && Number.isFinite(obj.poseIndex)) {
    patch.poseIndex = Math.floor(obj.poseIndex);
  }
  return patch;
}

function isCatalogItemShape(raw: unknown): raw is CatalogItem {
  if (!raw || typeof raw !== 'object') {
    return false;
  }
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    typeof obj.name === 'string' &&
    Boolean(obj.asset && typeof obj.asset === 'object')
  );
}

/**
 * Provides the 4-tab Character Gallery sidebar WebviewView (`memeCompanion.galleryView`).
 */
export class MemeGalleryProvider implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;
  private codexCacheMemory: CatalogItem[] | null = null;
  private codexLoadInFlight: Promise<
    { ok: true; items: CatalogItem[]; fromCache: boolean } | { ok: false; error: string }
  > | null = null;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly stateStore: StateStore,
    private readonly overlayClient: OverlayClient,
  ) {
    fs.mkdirSync(this.stateStore.getCustomAssetsDir(), { recursive: true });
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.extensionUri, 'media'),
        vscode.Uri.file(this.stateStore.getCustomAssetsDir()),
      ],
    };

    webviewView.webview.html = this.buildHtml(webviewView.webview);

    webviewView.webview.onDidReceiveMessage((msg: IncomingWebviewMessage) => {
      void this.handleMessage(msg);
    });

    webviewView.onDidDispose(() => {
      if (this.view === webviewView) {
        this.view = undefined;
      }
    });
  }

  notifyStateChanged(): void {
    if (!this.view) {
      return;
    }
    void this.postMessage({
      type: 'companionsUpdated',
      companions: this.getActiveCompanions(),
      savedCount: this.overlayClient.getSavedCompanions().length,
      overlayStatus: this.overlayClient.getStatus(),
      poseCycleMs: this.getPoseCycleMs(),
    });
  }

  notifyStatusChanged(status: OverlayStatus): void {
    if (!this.view) {
      return;
    }
    void this.postMessage({
      type: 'overlayStatus',
      overlayStatus: status,
      companions: this.getActiveCompanions(),
      savedCount: this.overlayClient.getSavedCompanions().length,
    });
  }

  private installingRuntime = false;

  async installOverlayRuntimeWithProgress(): Promise<{ ok: boolean; reason?: string }> {
    if (this.installingRuntime) {
      return { ok: false, reason: 'Overlay runtime installation is already in progress.' };
    }
    this.installingRuntime = true;
    try {
      const result = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: 'Meme Companion: Installing Floating Overlay Runtime (one-time setup)...',
          cancellable: false,
        },
        async (progress) => {
          progress.report({ message: 'Downloading Electron & WebSocket runtime...' });
          return installManagedOverlayRuntime(
            this.extensionUri.fsPath,
            this.stateStore.getManagedOverlayDir(),
            (msg) => progress.report({ message: msg }),
          );
        },
      );

      this.overlayClient.refreshRuntimeStatus();
      await this.postFullInitState();

      if (result.ok) {
        await this.postToast('info', 'Floating overlay runtime installed! Click Summon to spawn companions.');
        return { ok: true };
      }

      const reason = result.reason || 'Failed to install floating overlay runtime.';
      await this.postToast('error', reason);
      if (reason.includes('nodejs.org')) {
        const action = await vscode.window.showErrorMessage(reason, 'Download Node.js');
        if (action === 'Download Node.js') {
          await vscode.env.openExternal(vscode.Uri.parse('https://nodejs.org'));
        }
      }
      return { ok: false, reason };
    } finally {
      this.installingRuntime = false;
    }
  }

  async summonCatalogItem(item: CatalogItem): Promise<{ ok: boolean; reason?: string }> {
    const runtimeCheck = this.overlayClient.checkRuntimeAvailability();
    if (!runtimeCheck.ok) {
      const choice = await vscode.window.showInformationMessage(
        'Meme Companion needs a one-time install of the floating overlay runtime (~100 MB) so characters can float anywhere on your screen.',
        'Install Floating Overlay',
        'Cancel',
      );
      if (choice !== 'Install Floating Overlay') {
        await this.postToast('info', 'You can preview characters inside the sidebar or install the overlay anytime.');
        return { ok: false, reason: runtimeCheck.reason };
      }
      const installRes = await this.installOverlayRuntimeWithProgress();
      if (!installRes.ok) {
        return installRes;
      }
    }

    const active = this.getActiveCompanions();
    if (active.length >= MAX_COMPANIONS) {
      const reason = `Maximum of ${MAX_COMPANIONS} floating companions reached. Remove one before adding another.`;
      await this.postToast('error', reason);
      return { ok: false, reason };
    }

    const pos = computeStaggeredPosition(active);
    const id = `comp-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
    const companion = createDefaultCompanion(item.asset, id, pos, item.name);

    const res = await this.overlayClient.spawnCompanion(companion);
    if (!res.ok) {
      await this.postToast('error', res.reason || 'Could not launch floating overlay.');
      this.notifyStateChanged();
      return res;
    }

    this.notifyStateChanged();
    return { ok: true };
  }

  private getActiveCompanions(): CompanionInstance[] {
    return this.overlayClient.getCompanions();
  }

  private toWebviewCatalogItem(item: CatalogItem): CatalogItem {
    const webview = this.view?.webview;
    if (!webview) {
      return item;
    }
    const candidate = item.previewUrl || (item.asset.type === 'animated-image' ? item.asset.imageUrl : '');
    if (typeof candidate === 'string' && path.isAbsolute(candidate)) {
      return {
        ...item,
        previewUrl: webview.asWebviewUri(vscode.Uri.file(candidate)).toString(),
      };
    }
    return item;
  }

  private getPoseCycleMs(): number {
    const raw = vscode.workspace
      .getConfiguration('memeCompanion')
      .get<number>('poseCycleMs', 2500);
    return Number.isFinite(raw) && raw >= 500 ? Math.min(30000, Math.round(raw)) : 2500;
  }

  private async postFullInitState(): Promise<void> {
    const persisted = this.stateStore.loadState();
    const customItems = persisted.customItems.map((item) => this.toWebviewCatalogItem(item));
    await this.postMessage({
      type: 'state',
      builtinCatalog: BUILTIN_CATALOG,
      companions: this.getActiveCompanions(),
      savedCount: this.overlayClient.getSavedCompanions().length,
      customItems,
      overlayStatus: this.overlayClient.refreshRuntimeStatus(),
      presetTags: SEVEN_TV_PRESET_TAGS,
      soundPresets: SOUND_PRESETS,
      curatedSites: CURATED_SITE_LINKS,
      maxCompanions: MAX_COMPANIONS,
      poseCycleMs: this.getPoseCycleMs(),
    });
  }

  private async postToast(level: 'info' | 'error', message: string): Promise<void> {
    await this.postMessage({ type: 'toast', level, message });
  }

  private async postMessage(payload: Record<string, unknown>): Promise<void> {
    if (!this.view) {
      return;
    }
    await this.view.webview.postMessage(payload);
  }

  private async handleMessage(msg: IncomingWebviewMessage): Promise<void> {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
      return;
    }

    switch (msg.type) {
      case 'init': {
        await this.postFullInitState();
        break;
      }

      case 'summon': {
        if (!isCatalogItemShape(msg.item)) {
          await this.postToast('error', 'Invalid character item selected.');
          return;
        }
        await this.summonCatalogItem(msg.item);
        break;
      }

      case 'updateCompanion': {
        if (typeof msg.id !== 'string') {
          return;
        }
        const patch = sanitizeOverlayPatch(msg.patch, this.stateStore.getCustomAssetsDir());
        await this.overlayClient.updateCompanion(msg.id, patch);
        this.notifyStateChanged();
        break;
      }

      case 'pickCompanionAudio': {
        if (typeof msg.id !== 'string') {
          return;
        }
        const picked = await vscode.window.showOpenDialog({
          title: 'Attach Custom Sound Effect (.mp3, .wav, .ogg, .m4a)',
          canSelectFiles: true,
          canSelectFolders: false,
          canSelectMany: false,
          filters: {
            'Audio Files': ['mp3', 'wav', 'ogg', 'm4a'],
          },
        });
        if (!picked || picked.length === 0) {
          return;
        }
        try {
          const copiedPath = this.stateStore.importLocalAsset(picked[0].fsPath, 'companion-audio');
          await this.overlayClient.updateCompanion(msg.id, {
            audioPath: copiedPath,
            soundPreset: 'custom',
            muted: false,
          });
          this.notifyStateChanged();
          await this.postToast('info', `Attached sound "${path.basename(picked[0].fsPath)}"!`);
        } catch (err) {
          await this.postToast(
            'error',
            err instanceof Error ? err.message : 'Failed to attach audio file.',
          );
        }
        break;
      }

      case 'removeCompanion': {
        if (typeof msg.id !== 'string') {
          return;
        }
        await this.overlayClient.removeCompanion(msg.id);
        this.notifyStateChanged();
        break;
      }

      case 'nextPose': {
        if (typeof msg.id !== 'string') {
          return;
        }
        await this.overlayClient.nextPose(msg.id);
        break;
      }

      case 'toggleAllVisibility': {
        if (!this.overlayClient.isConnected()) {
          const saved = this.overlayClient.getSavedCompanions();
          if (saved.length === 0) {
            await this.postToast('info', 'No companions on screen yet — summon one below!');
            return;
          }
          await this.overlayClient.restoreOverlay(true);
          this.notifyStateChanged();
          return;
        }
        const active = this.getActiveCompanions();
        if (active.length === 0) {
          await this.postToast('info', 'No companions on screen yet — summon one below!');
          return;
        }
        const nextVisible =
          typeof msg.visible === 'boolean'
            ? msg.visible
            : !active.some((comp) => comp.visible);
        await this.overlayClient.setAllVisibility(nextVisible);
        this.notifyStateChanged();
        break;
      }

      case 'restoreOverlay': {
        const restored = await this.overlayClient.restoreOverlay(true);
        if (!restored) {
          await this.postToast('info', 'No saved companions to restore — summon one below!');
        }
        this.notifyStateChanged();
        break;
      }

      case 'stopOverlay': {
        await this.overlayClient.shutdownOverlay();
        this.notifyStateChanged();
        await this.postToast('info', 'Floating overlay stopped.');
        break;
      }

      case 'retryOverlay': {
        this.overlayClient.refreshRuntimeStatus();
        const status = this.overlayClient.getStatus();
        if (status.state !== 'missing-runtime' && this.getActiveCompanions().length > 0) {
          await this.overlayClient.ensureConnected();
        }
        await this.postFullInitState();
        break;
      }

      case 'installOverlayRuntime': {
        await this.installOverlayRuntimeWithProgress();
        break;
      }

      case 'configureOverlayPath': {
        const picked = await vscode.window.showOpenDialog({
          title: 'Select @meme-companion/overlay folder (containing main.js)',
          canSelectFiles: false,
          canSelectFolders: true,
          canSelectMany: false,
        });
        if (!picked || picked.length === 0) {
          return;
        }
        const selectedDir = picked[0].fsPath;
        await vscode.workspace
          .getConfiguration('memeCompanion')
          .update('overlayPath', selectedDir, vscode.ConfigurationTarget.Global);
        this.overlayClient.refreshRuntimeStatus();
        await this.postFullInitState();
        break;
      }

      case 'search7tv': {
        const query = typeof msg.query === 'string' ? msg.query.trim() : '';
        try {
          const items = await searchSevenTvEmotes(query || 'aemeath', 24);
          await this.postMessage({
            type: 'search7tvResult',
            query: query || 'aemeath',
            items,
          });
        } catch (err) {
          await this.postMessage({
            type: 'search7tvResult',
            query: query || 'aemeath',
            items: [],
            error:
              err instanceof Error
                ? `7TV search failed (${err.message}). Check network and click Retry.`
                : '7TV search failed. Please retry.',
          });
        }
        break;
      }

      case 'loadCodexPets': {
        await this.handleLoadCodexPets(Boolean(msg.forceRefresh));
        break;
      }

      case 'searchCodexPets': {
        const query = typeof msg.query === 'string' ? msg.query : '';
        const tag = typeof msg.tag === 'string' ? msg.tag : undefined;
        const catalog = await this.ensureCodexCatalog(false);
        if (!catalog.ok) {
          await this.postMessage({
            type: 'codexPetsResult',
            items: [],
            totalCount: 0,
            fromCache: false,
            error: catalog.error,
          });
          return;
        }
        const filtered = filterCodexPets(catalog.items, query, tag);
        await this.postMessage({
          type: 'codexSearchResult',
          items: filtered.slice(0, 60),
          totalCount: filtered.length,
        });
        break;
      }

      case 'importCustomUrl': {
        await this.handleImportCustomUrl(msg);
        break;
      }

      case 'pickLocalImage': {
        const picked = await vscode.window.showOpenDialog({
          title: 'Choose Character Image (GIF, WebP, PNG, APNG)',
          canSelectFiles: true,
          canSelectFolders: false,
          canSelectMany: false,
          filters: {
            'Animated / Image Files': ['gif', 'webp', 'png', 'apng', 'jpg', 'jpeg'],
          },
        });
        if (!picked || picked.length === 0) {
          return;
        }
        try {
          const copiedPath = this.stateStore.importLocalAsset(picked[0].fsPath, 'custom-img');
          const previewUrl = this.view
            ? this.view.webview.asWebviewUri(vscode.Uri.file(copiedPath)).toString()
            : copiedPath;
          const suggestedName = path.basename(
            picked[0].fsPath,
            path.extname(picked[0].fsPath),
          );
          await this.postMessage({
            type: 'pickedLocalImage',
            filePath: copiedPath,
            previewUrl,
            suggestedName,
          });
        } catch (err) {
          await this.postToast(
            'error',
            `Could not import image file: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        break;
      }

      case 'pickLocalAudio': {
        const picked = await vscode.window.showOpenDialog({
          title: 'Choose Optional Sound Clip (MP3, WAV, OGG, M4A)',
          canSelectFiles: true,
          canSelectFolders: false,
          canSelectMany: false,
          filters: {
            'Audio Files': ['mp3', 'wav', 'ogg', 'm4a'],
          },
        });
        if (!picked || picked.length === 0) {
          return;
        }
        try {
          const copiedPath = this.stateStore.importLocalAsset(picked[0].fsPath, 'custom-sfx');
          await this.postMessage({
            type: 'pickedLocalAudio',
            filePath: copiedPath,
            fileName: path.basename(picked[0].fsPath),
          });
        } catch (err) {
          await this.postToast(
            'error',
            `Could not import audio file: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        break;
      }

      case 'saveCustomLocal': {
        await this.handleSaveCustomLocal(msg);
        break;
      }

      case 'removeCustomItem': {
        if (typeof msg.id !== 'string') {
          return;
        }
        const next = this.stateStore.removeCustomItem(msg.id);
        await this.postMessage({
          type: 'customItemsUpdated',
          customItems: next.customItems.map((item) => this.toWebviewCatalogItem(item)),
        });
        break;
      }

      case 'openExternal': {
        if (typeof msg.url !== 'string') {
          return;
        }
        try {
          const parsed = new URL(msg.url.trim());
          if (parsed.protocol !== 'https:') {
            await this.postToast('error', 'Only https:// external links are permitted.');
            return;
          }
          await vscode.env.openExternal(vscode.Uri.parse(parsed.toString()));
        } catch {
          await this.postToast('error', 'Invalid external URL.');
        }
        break;
      }
    }
  }

  private async loadFreshCodexCatalog(): Promise<
    { ok: true; items: CatalogItem[]; fromCache: boolean } | { ok: false; error: string }
  > {
    try {
      const freshItems = await fetchCodexPets();
      this.codexCacheMemory = freshItems;
      this.stateStore.saveCodexCache(freshItems);
      return { ok: true, items: freshItems, fromCache: false };
    } catch (err) {
      const staleFallback = this.stateStore.loadCodexCache(Number.MAX_SAFE_INTEGER);
      if (staleFallback && staleFallback.length > 0) {
        this.codexCacheMemory = staleFallback;
        return { ok: true, items: staleFallback, fromCache: true };
      }
      return {
        ok: false,
        error:
          err instanceof Error
            ? `Could not load Codex Pet catalog (${err.message}).`
            : 'Could not load Codex Pet catalog.',
      };
    }
  }

  private async ensureCodexCatalog(
    forceRefresh: boolean,
  ): Promise<{ ok: true; items: CatalogItem[]; fromCache: boolean } | { ok: false; error: string }> {
    if (!forceRefresh) {
      if (this.codexCacheMemory) {
        return { ok: true, items: this.codexCacheMemory, fromCache: true };
      }
      const diskCached = this.stateStore.loadCodexCache();
      if (diskCached) {
        this.codexCacheMemory = diskCached;
        return { ok: true, items: diskCached, fromCache: true };
      }
    }

    if (this.codexLoadInFlight) {
      return this.codexLoadInFlight;
    }

    this.codexLoadInFlight = this.loadFreshCodexCatalog().finally(() => {
      this.codexLoadInFlight = null;
    });
    return this.codexLoadInFlight;
  }

  private async handleLoadCodexPets(forceRefresh: boolean): Promise<void> {
    const res = await this.ensureCodexCatalog(forceRefresh);
    if (!res.ok) {
      await this.postMessage({
        type: 'codexPetsResult',
        items: [],
        totalCount: 0,
        fromCache: false,
        error: res.error,
      });
      return;
    }

    await this.postMessage({
      type: 'codexPetsResult',
      items: res.items.slice(0, 60),
      totalCount: res.items.length,
      fromCache: res.fromCache,
    });
  }

  private isWithinCustomAssetsDir(targetPath: string): boolean {
    if (!targetPath) {
      return false;
    }
    try {
      const customDir = fs.realpathSync(this.stateStore.getCustomAssetsDir());
      const resolved = fs.realpathSync(path.resolve(targetPath));
      if (!fs.statSync(resolved).isFile()) {
        return false;
      }
      const normalize = (p: string): string =>
        process.platform === 'win32' ? p.toLowerCase() : p;
      const rel = path.relative(normalize(customDir), normalize(resolved));
      return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
    } catch {
      return false;
    }
  }

  private async handleImportCustomUrl(msg: IncomingWebviewMessage): Promise<void> {
    const rawUrl = typeof msg.url === 'string' ? msg.url.trim() : '';
    const caption = typeof msg.caption === 'string' ? msg.caption.trim() : '';
    const summonImmediately = Boolean(msg.summonImmediately);

    if (!rawUrl) {
      await this.postMessage({
        type: 'customImportResult',
        ok: false,
        error: 'Please paste an image URL, 7TV emote link, or Tenor/GIPHY link.',
      });
      return;
    }

    try {
      const resolved = await resolveCustomMediaUrl(rawUrl);
      const item: CatalogItem = {
        id: `custom-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
        name: resolved.title || 'Custom Character',
        category: 'custom',
        previewUrl: resolved.imageUrl,
        tags: ['custom', resolved.source],
        description: caption ? `Caption: ${caption}` : `Imported via ${resolved.source}`,
        asset: {
          type: 'animated-image',
          imageUrl: resolved.imageUrl,
          ...(caption ? { caption } : {}),
          source: resolved.source === '7tv' ? '7tv' : 'custom',
        },
      };

      const nextState = this.stateStore.addCustomItem(item);
      let summoned = false;
      if (summonImmediately) {
        const summonRes = await this.summonCatalogItem(item);
        summoned = summonRes.ok;
      }

      await this.postMessage({
        type: 'customImportResult',
        ok: true,
        item: this.toWebviewCatalogItem(item),
        customItems: nextState.customItems.map((entry) => this.toWebviewCatalogItem(entry)),
        summoned,
      });
    } catch (err) {
      await this.postMessage({
        type: 'customImportResult',
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async handleSaveCustomLocal(msg: IncomingWebviewMessage): Promise<void> {
    const imagePath = typeof msg.imagePath === 'string' ? msg.imagePath.trim() : '';
    const nameInput = typeof msg.name === 'string' ? msg.name.trim() : '';
    const caption = typeof msg.caption === 'string' ? msg.caption.trim() : '';
    const audioPath = typeof msg.audioPath === 'string' ? msg.audioPath.trim() : '';
    const summonImmediately = Boolean(msg.summonImmediately);

    if (!imagePath || !this.isWithinCustomAssetsDir(imagePath)) {
      await this.postMessage({
        type: 'customImportResult',
        ok: false,
        error: 'Please choose a valid local image file first.',
      });
      return;
    }

    if (audioPath && !this.isWithinCustomAssetsDir(audioPath)) {
      await this.postMessage({
        type: 'customImportResult',
        ok: false,
        error: 'Please choose a valid local audio file.',
      });
      return;
    }

    const baseName =
      nameInput || path.basename(imagePath, path.extname(imagePath)) || 'Local Meme';
    const item: CatalogItem = {
      id: `custom-local-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      name: baseName,
      category: 'custom',
      previewUrl: imagePath,
      tags: ['custom', 'local', ...(audioPath ? ['sound'] : [])],
      description: caption || (audioPath ? 'Local image + sound' : 'Local image'),
      asset: {
        type: 'animated-image',
        imageUrl: imagePath,
        ...(caption ? { caption } : {}),
        ...(audioPath ? { audioPath } : {}),
        source: 'custom',
      },
    };

    const nextState = this.stateStore.addCustomItem(item);
    let summoned = false;
    if (summonImmediately) {
      const summonRes = await this.summonCatalogItem(item);
      summoned = summonRes.ok;
    }

    await this.postMessage({
      type: 'customImportResult',
      ok: true,
      item: this.toWebviewCatalogItem(item),
      customItems: nextState.customItems.map((entry) => this.toWebviewCatalogItem(entry)),
      summoned,
    });
  }

  private buildHtml(webview: vscode.Webview): string {
    const nonce = getNonce();
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'media', 'gallery.css'),
    );
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'media', 'gallery.js'),
    );

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} https: data: blob:; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
  <link rel="stylesheet" href="${styleUri}">
  <title>Meme Companion Gallery</title>
</head>
<body>
  <div id="app" class="app-shell">
    <header class="top-bar">
      <div class="brand-row">
        <div class="brand-title">
          <span class="brand-name">Meme Companion</span>
          <span id="status-pill" class="status-pill status-disconnected">Standby</span>
        </div>
        <div class="header-actions">
          <button id="btn-restore-overlay" class="icon-btn is-hidden" type="button" title="Restore saved companions onto screen">Restore</button>
          <button id="btn-toggle-visibility" class="icon-btn" type="button" title="Show or hide all companions on screen">Show/Hide</button>
          <button id="btn-stop-overlay" class="icon-btn danger-subtle" type="button" title="Stop background floating overlay">Stop</button>
        </div>
      </div>
      <div id="toast-banner" class="toast-banner is-hidden" role="status" aria-live="polite"></div>
    </header>

    <section id="missing-runtime-banner" class="fallback-banner is-hidden">
      <div class="fallback-title">Floating Overlay Setup (One-Time)</div>
      <p id="missing-runtime-reason" class="fallback-reason"></p>
      <div class="fallback-actions">
        <button id="btn-install-runtime" class="primary-btn" type="button">Install Floating Overlay</button>
        <button id="btn-configure-path" class="secondary-btn" type="button">Choose Folder...</button>
        <button id="btn-retry-overlay" class="secondary-btn" type="button">Retry</button>
      </div>
      <p class="fallback-hint">Installs Electron into VS Code extension storage once (~100 MB). You can preview characters below right away.</p>
    </section>

    <section id="live-preview-box" class="preview-stage-card is-hidden">
      <div class="preview-stage-header">
        <span id="preview-title" class="preview-title">In-Sidebar Preview</span>
        <button id="btn-close-preview" class="text-btn" type="button">Close</button>
      </div>
      <div id="preview-stage" class="preview-stage" tabindex="0">
        <div id="preview-visual" class="preview-visual"></div>
        <div id="preview-caption" class="preview-caption">Hover to preview animation</div>
      </div>
    </section>

    <section class="active-panel">
      <div class="section-heading">
        <span id="active-heading-label">Active on Screen</span>
        <span id="active-count-badge" class="count-badge">0 / 8</span>
      </div>
      <div id="active-list" class="active-list"></div>
    </section>

    <nav class="tab-bar" role="tablist" aria-label="Character sources">
      <button class="tab-btn is-active" type="button" role="tab" aria-selected="true" data-tab="builtin">Built-in</button>
      <button class="tab-btn" type="button" role="tab" aria-selected="false" data-tab="7tv">7TV Emotes</button>
      <button class="tab-btn" type="button" role="tab" aria-selected="false" data-tab="codex">Codex Pet</button>
      <button class="tab-btn" type="button" role="tab" aria-selected="false" data-tab="custom">Custom &amp; Sites</button>
    </nav>

    <main class="tab-panels">
      <section id="panel-builtin" class="tab-panel is-active" role="tabpanel">
        <div class="panel-intro">Offline-ready chibi rigs. Hover a card to preview, or click <strong>Summon</strong> to float anywhere on screen!</div>
        <div id="builtin-grid" class="card-grid"></div>
      </section>

      <section id="panel-7tv" class="tab-panel is-hidden" role="tabpanel">
        <form id="form-7tv" class="search-row">
          <input id="input-7tv" class="text-input" type="search" placeholder="Search 7TV emotes (e.g. aemeath, doro, cat)..." />
          <button class="primary-btn" type="submit">Search</button>
        </form>
        <div id="chips-7tv" class="chip-row"></div>
        <div id="status-7tv" class="panel-status is-hidden"></div>
        <div id="grid-7tv" class="card-grid"></div>
        <div class="panel-footer">
          <button id="link-7tv-browse" class="link-btn" type="button">Browse more emotes on 7tv.app/emotes ↗</button>
        </div>
      </section>

      <section id="panel-codex" class="tab-panel is-hidden" role="tabpanel">
        <div class="search-row">
          <input id="input-codex" class="text-input" type="search" placeholder="Filter 1,270+ pets (aemeath, doro, frieren, miku)..." />
          <button id="btn-refresh-codex" class="secondary-btn" type="button" title="Refresh Codex Pet catalog">Refresh</button>
        </div>
        <div id="chips-codex" class="chip-row"></div>
        <div id="status-codex" class="panel-status is-hidden"></div>
        <div id="grid-codex" class="card-grid"></div>
        <div class="panel-footer">
          <button id="link-codex-browse" class="link-btn" type="button">Open Codex Pet Gallery (codex-pet.org) ↗</button>
        </div>
      </section>

      <section id="panel-custom" class="tab-panel is-hidden" role="tabpanel">
        <div class="custom-card">
          <h3 class="custom-heading">Paste Image or Emote URL</h3>
          <p class="custom-help">Supports direct <code>.gif</code> / <code>.webp</code> / <code>.png</code> links, <code>7tv.app/emotes/...</code> links, or Tenor/GIPHY pages (tip: right-click GIF → <em>Copy Image Address</em>).</p>
          <form id="form-custom-url" class="stack-form">
            <input id="custom-url-input" class="text-input" type="url" placeholder="https://7tv.app/emotes/... or direct .gif/.webp URL" />
            <input id="custom-url-caption" class="text-input" type="text" placeholder="Optional meme caption (e.g. lalala~)" />
            <div class="inline-actions">
              <button id="btn-import-url-save" class="secondary-btn" type="button">Save Only</button>
              <button class="primary-btn" type="submit">Import &amp; Summon</button>
            </div>
          </form>
        </div>

        <div class="custom-card">
          <h3 class="custom-heading">Import Local File + Optional Audio</h3>
          <p class="custom-help">Files are copied safely into VS Code extension storage so the floating overlay can play them offline.</p>
          <div class="stack-form">
            <div class="inline-actions">
              <button id="btn-pick-image" class="secondary-btn" type="button">Pick GIF / WebP / PNG...</button>
              <span id="picked-image-label" class="picked-label">No image selected</span>
            </div>
            <div class="inline-actions">
              <button id="btn-pick-audio" class="secondary-btn" type="button">Optional Audio (.mp3/.wav)...</button>
              <span id="picked-audio-label" class="picked-label">None</span>
              <button id="btn-clear-audio" class="text-btn is-hidden" type="button">Clear</button>
            </div>
            <input id="custom-local-name" class="text-input" type="text" placeholder="Character name (optional)" />
            <input id="custom-local-caption" class="text-input" type="text" placeholder="Optional meme caption" />
            <div class="inline-actions">
              <button id="btn-save-local-only" class="secondary-btn" type="button">Save Local</button>
              <button id="btn-save-local-summon" class="primary-btn" type="button">Save &amp; Summon</button>
            </div>
          </div>
        </div>

        <div class="custom-card">
          <div class="section-heading">
            <span>Saved Custom Characters</span>
            <span id="custom-count-badge" class="count-badge">0</span>
          </div>
          <div id="custom-list" class="card-grid"></div>
        </div>

        <div class="custom-card">
          <h3 class="custom-heading">Curated Character Sites</h3>
          <div id="curated-sites-list" class="sites-list"></div>
        </div>
      </section>
    </main>
  </div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
