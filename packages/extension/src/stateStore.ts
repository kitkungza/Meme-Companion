import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  MAX_COMPANIONS,
  type CatalogItem,
  type CompanionInstance,
  type PersistedState,
} from '@meme-companion/shared';

const DEFAULT_CODEX_CACHE_MAX_AGE_MS = 86_400_000;

interface CodexCachePayload {
  cachedAt: number;
  items: CatalogItem[];
}

function createEmptyState(): PersistedState {
  return {
    version: 1,
    companions: [],
    customItems: [],
    favorites: [],
  };
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const suffix = crypto.randomBytes(4).toString('hex');
  const tmpPath = `${filePath}.${process.pid}.${suffix}.tmp`;
  try {
    fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore temp cleanup failure.
    }
    throw err;
  }
}

function isValidCompanionRecord(raw: unknown): raw is CompanionInstance {
  if (!raw || typeof raw !== 'object') {
    return false;
  }
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    obj.id.trim().length > 0 &&
    Boolean(obj.asset && typeof obj.asset === 'object')
  );
}

function isValidCatalogItemRecord(raw: unknown): raw is CatalogItem {
  if (!raw || typeof raw !== 'object') {
    return false;
  }
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    obj.id.trim().length > 0 &&
    typeof obj.name === 'string' &&
    Boolean(obj.asset && typeof obj.asset === 'object')
  );
}

/**
 * Disk-backed state and 24-hour catalog cache stored under VS Code `globalStorageUri`.
 */
export class StateStore {
  constructor(private readonly storageDir: string) {}

  getSessionFilePath(): string {
    return path.join(this.storageDir, 'overlay-session.json');
  }

  getStateFilePath(): string {
    return path.join(this.storageDir, 'state.json');
  }

  getCustomAssetsDir(): string {
    return path.join(this.storageDir, 'custom');
  }

  getManagedOverlayDir(): string {
    return path.join(this.storageDir, 'overlay-runtime');
  }

  private getCodexCacheFilePath(): string {
    return path.join(this.storageDir, 'cache', 'codex-pets.json');
  }

  loadState(): PersistedState {
    const stateFile = this.getStateFilePath();
    if (!fs.existsSync(stateFile)) {
      return createEmptyState();
    }

    try {
      const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as Partial<PersistedState> | null;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return createEmptyState();
      }

      const companions: CompanionInstance[] = [];
      const seenCompanionIds = new Set<string>();
      if (Array.isArray(parsed.companions)) {
        for (const entry of parsed.companions) {
          if (companions.length >= MAX_COMPANIONS) {
            break;
          }
          if (isValidCompanionRecord(entry) && !seenCompanionIds.has(entry.id)) {
            seenCompanionIds.add(entry.id);
            companions.push(entry);
          }
        }
      }

      const customItems: CatalogItem[] = [];
      const seenCustomIds = new Set<string>();
      if (Array.isArray(parsed.customItems)) {
        for (const entry of parsed.customItems) {
          if (isValidCatalogItemRecord(entry) && !seenCustomIds.has(entry.id)) {
            seenCustomIds.add(entry.id);
            customItems.push(entry);
          }
        }
      }

      const favorites = Array.isArray(parsed.favorites)
        ? parsed.favorites.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : [];

      return {
        version: 1,
        companions,
        customItems,
        favorites,
      };
    } catch {
      return createEmptyState();
    }
  }

  saveState(state: PersistedState): void {
    const normalized: PersistedState = {
      version: 1,
      companions: Array.isArray(state.companions)
        ? state.companions.slice(0, MAX_COMPANIONS)
        : [],
      customItems: Array.isArray(state.customItems) ? state.customItems : [],
      favorites: Array.isArray(state.favorites) ? state.favorites : [],
    };
    writeJsonAtomic(this.getStateFilePath(), normalized);
  }

  addCompanion(comp: CompanionInstance): {
    added: boolean;
    reason?: string;
    state: PersistedState;
  } {
    const state = this.loadState();
    const existingIndex = state.companions.findIndex((c) => c.id === comp.id);
    if (existingIndex >= 0) {
      state.companions[existingIndex] = comp;
      this.saveState(state);
      return { added: true, state };
    }

    if (state.companions.length >= MAX_COMPANIONS) {
      return {
        added: false,
        reason: `Maximum of ${MAX_COMPANIONS} floating companions reached`,
        state,
      };
    }

    state.companions.push(comp);
    this.saveState(state);
    return { added: true, state };
  }

  updateCompanion(
    id: string,
    patch: Partial<Omit<CompanionInstance, 'id'>>,
  ): PersistedState {
    const state = this.loadState();
    const idx = state.companions.findIndex((c) => c.id === id);
    if (idx === -1) {
      return state;
    }

    state.companions[idx] = {
      ...state.companions[idx],
      ...patch,
      id: state.companions[idx].id,
    };
    this.saveState(state);
    return state;
  }

  removeCompanion(id: string): PersistedState {
    const state = this.loadState();
    const nextCompanions = state.companions.filter((c) => c.id !== id);
    if (nextCompanions.length === state.companions.length) {
      return state;
    }
    state.companions = nextCompanions;
    this.saveState(state);
    return state;
  }

  replaceCompanions(companions: CompanionInstance[]): PersistedState {
    const state = this.loadState();
    state.companions = companions.slice(0, MAX_COMPANIONS);
    this.saveState(state);
    return state;
  }

  addCustomItem(item: CatalogItem): PersistedState {
    const state = this.loadState();
    const existingIndex = state.customItems.findIndex((entry) => entry.id === item.id);
    if (existingIndex >= 0) {
      state.customItems[existingIndex] = item;
    } else {
      state.customItems.unshift(item);
    }
    this.saveState(state);
    return state;
  }

  removeCustomItem(id: string): PersistedState {
    const state = this.loadState();
    const nextItems = state.customItems.filter((entry) => entry.id !== id);
    if (nextItems.length === state.customItems.length) {
      return state;
    }
    state.customItems = nextItems;
    this.saveState(state);
    return state;
  }

  loadCodexCache(
    maxAgeMs = DEFAULT_CODEX_CACHE_MAX_AGE_MS,
    nowMs = Date.now(),
  ): CatalogItem[] | null {
    const cacheFile = this.getCodexCacheFilePath();
    if (!fs.existsSync(cacheFile)) {
      return null;
    }

    try {
      const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as Partial<CodexCachePayload> | null;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        typeof parsed.cachedAt !== 'number' ||
        !Number.isFinite(parsed.cachedAt) ||
        !Array.isArray(parsed.items)
      ) {
        return null;
      }

      const ageMs = nowMs - parsed.cachedAt;
      if (ageMs < 0 || ageMs > maxAgeMs) {
        return null;
      }

      return parsed.items.filter(isValidCatalogItemRecord);
    } catch {
      return null;
    }
  }

  saveCodexCache(items: CatalogItem[], nowMs = Date.now()): void {
    const payload: CodexCachePayload = {
      cachedAt: nowMs,
      items,
    };
    writeJsonAtomic(this.getCodexCacheFilePath(), payload);
  }

  importLocalAsset(sourcePath: string, prefix = 'asset'): string {
    const customDir = this.getCustomAssetsDir();
    fs.mkdirSync(customDir, { recursive: true });

    const ext = path.extname(sourcePath).toLowerCase();
    const rawBase = path.basename(sourcePath, path.extname(sourcePath));
    const safeBase =
      rawBase
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || prefix;
    const uniqueSuffix = crypto.randomBytes(3).toString('hex');
    const destPath = path.join(customDir, `${safeBase}-${uniqueSuffix}${ext}`);

    fs.copyFileSync(sourcePath, destPath);
    return destPath;
  }
}
