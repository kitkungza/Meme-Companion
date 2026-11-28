import * as fs from 'node:fs';
import * as path from 'node:path';

export interface ResolveOverlayOptions {
  configuredPath?: string;
  extensionPath: string;
  managedRuntimeDir?: string;
  platform?: NodeJS.Platform;
  existsSync?: (targetPath: string) => boolean;
  readFileSync?: (targetPath: string, encoding: BufferEncoding) => string;
}

export type OverlayRuntimeResolution =
  | {
      ok: true;
      overlayDir: string;
      electronBin: string;
      entryScript: string;
      source: 'setting' | 'managed' | 'default-paths' | 'sibling';
    }
  | {
      ok: false;
      reason: string;
    };

function collectAncestorSearchDirs(overlayDir: string, platform: NodeJS.Platform): string[] {
  const dirs: string[] = [];
  const seen = new Set<string>();
  let current = path.resolve(overlayDir);

  for (let depth = 0; depth < 5; depth += 1) {
    const key = platform === 'win32' ? current.toLowerCase() : current;
    if (!seen.has(key)) {
      seen.add(key);
      dirs.push(current);
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }

  return dirs;
}

function findElectronBinary(
  overlayDir: string,
  platform: NodeJS.Platform,
  existsSync: (targetPath: string) => boolean,
): string | null {
  const searchDirs = collectAncestorSearchDirs(overlayDir, platform);

  // Prefer native electron binary over .cmd shims on Windows to avoid flashing console windows.
  const nativeCandidates = (baseDir: string): string[] => {
    if (platform === 'win32') {
      return [path.join(baseDir, 'node_modules', 'electron', 'dist', 'electron.exe')];
    }
    if (platform === 'darwin') {
      return [
        path.join(
          baseDir,
          'node_modules',
          'electron',
          'dist',
          'Electron.app',
          'Contents',
          'MacOS',
          'Electron',
        ),
      ];
    }
    return [path.join(baseDir, 'node_modules', 'electron', 'dist', 'electron')];
  };

  const shimCandidates = (baseDir: string): string[] => {
    if (platform === 'win32') {
      return [
        path.join(baseDir, 'node_modules', '.bin', 'electron.exe'),
        path.join(baseDir, 'node_modules', '.bin', 'electron.cmd'),
      ];
    }
    return [path.join(baseDir, 'node_modules', '.bin', 'electron')];
  };

  for (const baseDir of searchDirs) {
    for (const candidate of nativeCandidates(baseDir)) {
      if (existsSync(candidate)) {
        return candidate;
      }
    }
  }

  for (const baseDir of searchDirs) {
    for (const candidate of shimCandidates(baseDir)) {
      if (existsSync(candidate)) {
        return candidate;
      }
    }
  }

  return null;
}

function validateOverlayDirectory(
  overlayDir: string,
  source: 'setting' | 'managed' | 'default-paths' | 'sibling',
  platform: NodeJS.Platform,
  existsSync: (targetPath: string) => boolean,
): OverlayRuntimeResolution {
  const resolvedDir = path.resolve(overlayDir);
  const entryScript = path.join(resolvedDir, 'main.js');
  if (!existsSync(entryScript)) {
    return {
      ok: false,
      reason: `Overlay entrypoint not found at ${entryScript}`,
    };
  }

  const electronBin = findElectronBinary(resolvedDir, platform, existsSync);
  if (!electronBin) {
    return {
      ok: false,
      reason: `Electron runtime binary not found for overlay directory ${resolvedDir}. Run npm install in the workspace or set memeCompanion.overlayPath.`,
    };
  }

  return {
    ok: true,
    overlayDir: resolvedDir,
    electronBin,
    entryScript,
    source,
  };
}

function readDefaultOverlayDir(
  extensionPath: string,
  existsSync: (targetPath: string) => boolean,
  readFileSync: (targetPath: string, encoding: BufferEncoding) => string,
): string | null {
  const defaultPathsFile = path.join(extensionPath, 'dist', 'default-paths.json');
  if (!existsSync(defaultPathsFile)) {
    return null;
  }

  try {
    const raw = readFileSync(defaultPathsFile, 'utf8');
    const parsed = JSON.parse(raw) as { overlayDir?: unknown };
    if (typeof parsed?.overlayDir === 'string' && parsed.overlayDir.trim().length > 0) {
      return parsed.overlayDir.trim();
    }
  } catch {
    // Ignore malformed default-paths.json and continue fallback resolution.
  }
  return null;
}

/**
 * Resolves the local `@meme-companion/overlay` directory and its Electron executable.
 * Priority: explicit `memeCompanion.overlayPath` setting -> `dist/default-paths.json` -> sibling `../overlay`.
 */
export function resolveOverlayRuntime(options: ResolveOverlayOptions): OverlayRuntimeResolution {
  const platform = options.platform ?? process.platform;
  const existsSync = options.existsSync ?? fs.existsSync;
  const readFileSync = options.readFileSync ?? fs.readFileSync;

  const configured = typeof options.configuredPath === 'string' ? options.configuredPath.trim() : '';
  if (configured.length > 0) {
    const res = validateOverlayDirectory(configured, 'setting', platform, existsSync);
    if (res.ok) {
      return res;
    }
    return {
      ok: false,
      reason: `Configured memeCompanion.overlayPath is invalid: ${res.reason}`,
    };
  }

  const managed =
    typeof options.managedRuntimeDir === 'string' ? options.managedRuntimeDir.trim() : '';
  if (managed.length > 0) {
    const managedRes = validateOverlayDirectory(managed, 'managed', platform, existsSync);
    if (managedRes.ok) {
      return managedRes;
    }
  }

  const defaultOverlayDir = readDefaultOverlayDir(options.extensionPath, existsSync, readFileSync);
  if (defaultOverlayDir) {
    const res = validateOverlayDirectory(defaultOverlayDir, 'default-paths', platform, existsSync);
    if (res.ok) {
      return res;
    }
  }

  const siblingOverlayDir = path.resolve(options.extensionPath, '..', 'overlay');
  const siblingResult = validateOverlayDirectory(siblingOverlayDir, 'sibling', platform, existsSync);
  if (siblingResult.ok) {
    return siblingResult;
  }

  return {
    ok: false,
    reason:
      'Floating overlay runtime is not installed yet. Click "Install Floating Overlay" for automatic one-time setup, or configure "memeCompanion.overlayPath".',
  };
}
