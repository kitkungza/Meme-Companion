import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function main() {
  const extDir = path.resolve(__dirname, '..');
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
