import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { resolveOverlayRuntime } from './overlayDiscovery';

export interface OverlayInstallResult {
  ok: boolean;
  overlayDir?: string;
  reason?: string;
}

const COPY_FILES = ['package.json', 'runtime-version.json', 'main.js', 'preload.js'];
const COPY_DIRS = ['src', 'renderer', 'vendor'];

function copyDirectoryRecursive(srcDir: string, destDir: string): void {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirectoryRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function readRuntimeVersion(dir: string): string | null {
  try {
    const raw = fs.readFileSync(path.join(dir, 'runtime-version.json'), 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    return typeof parsed?.version === 'string' ? parsed.version : null;
  } catch {
    return null;
  }
}

/**
 * Copies bundled `overlay-app` files from the extension package into the managed
 * `globalStorageUri/overlay-runtime` directory without touching `node_modules/`.
 */
export function syncBundledOverlayCode(
  extensionPath: string,
  managedRuntimeDir: string,
  force = false,
): boolean {
  const bundledDir = path.join(extensionPath, 'overlay-app');
  if (!fs.existsSync(path.join(bundledDir, 'main.js'))) {
    return false;
  }

  const bundledVersion = readRuntimeVersion(bundledDir);
  const installedVersion = readRuntimeVersion(managedRuntimeDir);
  const mainExists = fs.existsSync(path.join(managedRuntimeDir, 'main.js'));

  if (!force && mainExists && bundledVersion && bundledVersion === installedVersion) {
    return true;
  }

  fs.mkdirSync(managedRuntimeDir, { recursive: true });

  for (const fileName of COPY_FILES) {
    const src = path.join(bundledDir, fileName);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(managedRuntimeDir, fileName));
    }
  }

  for (const dirName of COPY_DIRS) {
    const src = path.join(bundledDir, dirName);
    if (fs.existsSync(src)) {
      copyDirectoryRecursive(src, path.join(managedRuntimeDir, dirName));
    }
  }

  return true;
}

/**
 * Installs Electron + ws into `globalStorageUri/overlay-runtime` using npm so
 * Marketplace installs work cleanly out-of-the-box on Windows, macOS, and Linux.
 */
export async function installManagedOverlayRuntime(
  extensionPath: string,
  managedRuntimeDir: string,
  onProgress?: (message: string) => void,
): Promise<OverlayInstallResult> {
  const synced = syncBundledOverlayCode(extensionPath, managedRuntimeDir, true);
  if (!synced) {
    return {
      ok: false,
      reason: 'Bundled overlay-app files were not found inside the extension package.',
    };
  }

  onProgress?.('Installing floating overlay runtime (Electron + WebSocket)...');

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;

  const installExit = await new Promise<{ code: number | null; stderr: string; enoent: boolean }>(
    (resolve) => {
      let stderr = '';
      let settled = false;
      const done = (result: { code: number | null; stderr: string; enoent: boolean }) => {
        if (settled) {
          return;
        }
        settled = true;
        resolve(result);
      };

      try {
        const child = spawn(
          npmCmd,
          ['install', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error'],
          {
            cwd: managedRuntimeDir,
            env,
            shell: process.platform === 'win32',
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
          },
        );

        child.stderr?.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
          if (stderr.length > 2000) {
            stderr = stderr.slice(-2000);
          }
        });

        child.once('error', (err: NodeJS.ErrnoException) => {
          done({
            code: null,
            stderr: err.message,
            enoent: err.code === 'ENOENT',
          });
        });

        child.once('exit', (code) => {
          done({ code, stderr, enoent: false });
        });
      } catch (err) {
        done({
          code: null,
          stderr: err instanceof Error ? err.message : String(err),
          enoent: false,
        });
      }
    },
  );

  if (installExit.enoent) {
    return {
      ok: false,
      reason:
        'Node.js / npm was not found on PATH. Please install Node.js (https://nodejs.org), reload VS Code, and click Install Floating Overlay again.',
    };
  }

  if (installExit.code !== 0) {
    const detail = installExit.stderr.trim() || `npm install exited with code ${installExit.code}`;
    return {
      ok: false,
      reason: `Overlay runtime install failed: ${detail}`,
    };
  }

  const verified = resolveOverlayRuntime({
    extensionPath,
    managedRuntimeDir,
  });
  if (!verified.ok) {
    return {
      ok: false,
      reason: `Install finished but overlay runtime could not be verified: ${verified.reason}`,
    };
  }

  return {
    ok: true,
    overlayDir: verified.overlayDir,
  };
}
