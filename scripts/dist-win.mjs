/**
 * Makes the Windows installer and the portable zip, on Windows or on Linux.
 *
 *   npm run dist:win                 installer and zip in release/
 *   npm run dist:win -- --installer  only the installer
 *   npm run dist:win -- --folder     only the app's folder, quicker while working on it
 *   npm run dist:win -- --quick      less squeezing: bigger files, much faster
 *   npm run dist:win -- --arm64      for Windows on Arm
 *   npm run dist:win -- --again      packs what was built the last time once more
 *
 * With `BLUEPRINT_VERSION=99.0.0` it calls itself that. Only for trying updates.
 */
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    installer: { type: 'boolean', default: false },
    folder: { type: 'boolean', default: false },
    quick: { type: 'boolean', default: false },
    arm64: { type: 'boolean', default: false },
    again: { type: 'boolean', default: false },
  },
});
const root = path.resolve(import.meta.dirname, '..');
const env = { ...process.env };
// Building never sends anything anywhere, whatever is set here. Only scripts/release.mjs does.
delete env.GH_TOKEN;
delete env.GITHUB_TOKEN;
const scratch = mkdtempSync(path.join(os.tmpdir(), 'blueprint-dist-'));
try {
  if (process.platform === 'win32') await startCompilerDirectly();
  else pretendWine();
  if (!values.again) {
    // First, because the app shows these in its settings.
    run('scripts/notices.mjs');
    run('node_modules/electron-vite/bin/electron-vite.js', 'build');
  }
  rmSync(path.join(root, 'release'), { recursive: true, force: true });
  run(
    'node_modules/electron-builder/cli.js',
    ...['--win', ...(values.installer ? ['nsis'] : []), values.arm64 ? '--arm64' : '--x64'],
    ...['--config', 'electron-builder.config.ts', '--publish', 'never'],
    ...(values.folder ? ['--dir'] : []),
    ...(values.quick ? ['-c.compression=store'] : []),
  );
  if (!values.folder) sayHowBig();
  run('scripts/check-package.mjs', values.arm64 ? 'arm64' : 'x64');
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

function run(script, ...args) {
  const { status } = spawnSync(process.execPath, [path.join(root, script), ...args], {
    cwd: root,
    env,
    stdio: 'inherit',
  });
  if (status !== 0) process.exit(status ?? 1);
}
/** The app shows how much there is to download, and stops when more arrives. The builder leaves that out. */
function sayHowBig() {
  const feed = path.join(root, 'release/latest.yml');
  const text = readFileSync(feed, 'utf8').replace(
    /(- url: (\S+)\n(\s+)sha512: \S+\n)(?!\s+size:)/g,
    (_all, lines, url, indent) =>
      `${lines}${indent}size: ${statSync(path.join(root, 'release', url)).size}\n`,
  );
  writeFileSync(feed, text);
}
/**
 * On Windows, electron-builder starts this version of the installer's compiler through a batch file,
 * and that one breaks arguments with quotes in them. The program itself is right next to it.
 */
async function startCompilerDirectly() {
  const file = path.join(root, 'node_modules/app-builder-lib/out/toolsets/windows.js');
  const { getMakeNsisPath } = createRequire(import.meta.url)(file);
  const folder = path.dirname((await getMakeNsisPath('1.2.1')).path);
  copyFileSync(path.join(folder, 'elevate.exe'), path.join(folder, 'windows/elevate.exe'));
  env.ELECTRON_BUILDER_NSIS_DIR = path.join(folder, 'windows');
}
/** See packaging/no-wine.mjs. electron-builder expects a folder that looks like a Wine install. */
function pretendWine() {
  for (const folder of ['bin', 'lib', 'wine-home']) mkdirSync(path.join(scratch, folder));
  const wine = path.join(scratch, 'bin/wine');
  writeFileSync(wine, `#!/bin/sh\nexec "${process.execPath}" "${root}/packaging/no-wine.mjs" "$@"\n`);
  chmodSync(wine, 0o755);
  env.ELECTRON_BUILDER_WINE_TOOLSET_DIR = scratch;
}
