import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function copyDirectoryRecursive(srcDir, destDir) {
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

async function stageBundledOverlayApp(extDir, extVersion) {
  const overlaySrcDir = path.resolve(extDir, '..', 'overlay');
  const sharedEntry = path.resolve(extDir, '..', 'shared', 'src', 'index.ts');
  const stageDir = path.join(extDir, 'overlay-app');

  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(stageDir, 'vendor', 'shared'), { recursive: true });

  // Bundle @meme-companion/shared into a single standalone CJS file so overlay-app
  // needs no monorepo symlinks on end-user machines.
  await esbuild.build({
    entryPoints: [sharedEntry],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: path.join(stageDir, 'vendor', 'shared', 'index.js'),
    sourcemap: false,
    logLevel: 'silent',
  });

  for (const fileName of ['main.js', 'preload.js']) {
    fs.copyFileSync(path.join(overlaySrcDir, fileName), path.join(stageDir, fileName));
  }
  copyDirectoryRecursive(path.join(overlaySrcDir, 'src'), path.join(stageDir, 'src'));
  copyDirectoryRecursive(path.join(overlaySrcDir, 'renderer'), path.join(stageDir, 'renderer'));

  const overlayPkg = JSON.parse(
    fs.readFileSync(path.join(overlaySrcDir, 'package.json'), 'utf8'),
  );
  const runtimePkg = {
    name: 'meme-companion-overlay-runtime',
    version: extVersion,
    private: true,
    main: 'main.js',
    dependencies: {
      electron: (overlayPkg.dependencies && overlayPkg.dependencies.electron) || '^45.5.0',
      ws: (overlayPkg.dependencies && overlayPkg.dependencies.ws) || '^8.23.1',
    },
  };
  fs.writeFileSync(
    path.join(stageDir, 'package.json'),
    `${JSON.stringify(runtimePkg, null, 2)}\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(stageDir, 'runtime-version.json'),
    `${JSON.stringify({ version: extVersion }, null, 2)}\n`,
    'utf8',
  );
}

async function main() {
  const extDir = path.resolve(__dirname, '..');
  const extPkg = JSON.parse(fs.readFileSync(path.join(extDir, 'package.json'), 'utf8'));
  const tscBin = require.resolve('typescript/bin/tsc', { paths: [extDir] });

  execFileSync(process.execPath, [tscBin, '-p', path.join(extDir, 'tsconfig.json')], {
    cwd: extDir,
    stdio: 'inherit',
  });

  const entryFile = path.join(extDir, 'src', 'extension.ts');
  if (fs.existsSync(entryFile)) {
    const distDir = path.join(extDir, 'dist');
    fs.mkdirSync(distDir, { recursive: true });

    await esbuild.build({
      entryPoints: [entryFile],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node20',
      outfile: path.join(distDir, 'extension.js'),
      external: ['vscode', 'bufferutil', 'utf-8-validate'],
      sourcemap: false,
      logLevel: 'silent',
    });

    await stageBundledOverlayApp(extDir, extPkg.version || '0.1.0');

    // Written for local dev only; excluded from published .vsix via .vscodeignore.
    const defaultPaths = {
      overlayDir: path.resolve(extDir, '..', 'overlay'),
    };
    fs.writeFileSync(
      path.join(distDir, 'default-paths.json'),
      `${JSON.stringify(defaultPaths, null, 2)}\n`,
      'utf8',
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
