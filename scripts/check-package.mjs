/**
 * Looks inside what was just packaged and stops when something is missing, unwanted or unlocked.
 *   node scripts/check-package.mjs [x64|arm64] [win|mac]
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { extractFile, getRawHeader, listPackage } from '@electron/asar';
import { FuseV1Options, getCurrentFuseWire } from '@electron/fuses';
import plist from 'plist';
import { NtExecutable, NtExecutableResource, Resource } from 'resedit';

const arch = process.argv[2] ?? 'x64';
const root = path.resolve(import.meta.dirname, '..');
const release = path.join(root, 'release');
const own = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
if (process.env.BLUEPRINT_VERSION) own.version = process.env.BLUEPRINT_VERSION;
const problems = [];
const need = (ok, problem) => ok || problems.push(problem);
const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1).padStart(7)} MB`;

// 1. The program itself: name, version, icon, and the fingerprint of the code it may start.
const mac = process.argv[3] === 'mac';
const { app, resources, program, seal, signed } = mac ? lookAtMac() : lookAtWindows();

// 2. The locks.
const wire = await getCurrentFuseWire(program);
const on = (fuse) => wire[fuse] === 49;
const locks = {
  RunAsNode: true,
  // See electron-builder.config.ts for why.
  EnableCookieEncryption: !mac || signed,
  EnableNodeOptionsEnvironmentVariable: false,
  EnableNodeCliInspectArguments: false,
  EnableEmbeddedAsarIntegrityValidation: true,
  OnlyLoadAppFromAsar: true,
  GrantFileProtocolExtraPrivileges: false,
};
for (const [name, wanted] of Object.entries(locks)) {
  need(on(FuseV1Options[name]) === wanted, `The ${name} lock is ${wanted ? 'off' : 'on'}.`);
}

// The program only starts when its code is the code it was packaged with.
const archive = path.join(resources, 'app.asar');
const { headerString } = getRawHeader(archive);
const sum = createHash('sha256').update(headerString).digest('hex');
need(seal.includes(sum), "The program wouldn't recognize its own code.");

// 3. What's in the archive, and what must not be.
const inside = listPackage(archive, { isPack: false }).map((file) => file.replaceAll('\\', '/'));
for (const file of [
  '/out/main/index.js',
  '/out/preload/index.cjs',
  '/out/renderer/index.html',
  '/node_modules/typescript-api/lib/typescript.js',
  '/node_modules/typescript-api/lib/lib.es5.d.ts',
  '/node_modules/typescript-api/lib/lib.dom.d.ts',
  '/node_modules/web-tree-sitter/web-tree-sitter.wasm',
  '/node_modules/tree-sitter-python/tree-sitter-python.wasm',
]) {
  need(inside.includes(file), `${file} is missing from the archive.`);
}
const unwanted = inside.filter(
  (file) =>
    /\.(map|pdb|tsx?|md|test\.js)$/i.test(file.replace(/\.d\.ts$/, '')) ||
    /\/(\.env|\.git|tests?|shots|docs|src)(\/|$)/i.test(file),
);
need(unwanted.length === 0, `Doesn't belong in the archive: ${unwanted.slice(0, 5).join(', ')}`);
const packages = new Set(
  inside.map((file) => /^\/node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file)?.[1]).filter(Boolean),
);
need(
  [...packages].sort().join() === 'node-pty,tree-sitter-python,typescript-api,web-tree-sitter',
  `These packages went in: ${[...packages].join(', ')}`,
);
const main = extractFile(archive, path.join('out', 'main', 'index.js')).toString();
need(!main.includes(root), 'The program holds paths from this computer.');

// 4. Real files next to the archive.
const pty = `app.asar.unpacked/node_modules/node-pty/prebuilds/${mac ? 'darwin' : 'win32'}-${arch}`;
for (const file of [
  `${pty}/pty.node`,
  ...(mac
    ? [`${pty}/spawn-helper`, 'icon.icns', 'LICENSES.chromium.html']
    : [
        `${pty}/conpty.node`,
        `${pty}/conpty/conpty.dll`,
        `${pty}/conpty/OpenConsole.exe`,
        `${pty}/winpty.dll`,
        `${pty}/winpty-agent.exe`,
        '../LICENSES.chromium.html',
      ]),
  'sample/kettle/package.json',
  'sample/kettle/gitignore.txt',
  'THIRD-PARTY-NOTICES.txt',
]) {
  need(existsSync(path.join(resources, file)), `${file} is missing.`);
}
const chips = readdirSync(path.join(resources, pty, '..'));
need(chips.length === 1, `It has terminal parts for ${chips.join(', ')}.`);
if (mac && process.platform !== 'win32') {
  const { mode } = statSync(path.join(resources, pty, 'spawn-helper'));
  need((mode & 0o111) === 0o111, "The terminal's helper has no permission to run, so no shell would start.");
}

// 5. Where it looks for new versions. A key in here would be everybody's.
const feed = path.join(resources, 'app-update.yml');
const source = existsSync(feed) ? readFileSync(feed, 'utf8') : '';
need(/^provider: github$/m.test(source), "It doesn't know where new versions come from.");
need(!/token|private|secret/i.test(source), 'app-update.yml holds something secret.');

const latest = path.join(release, 'latest.yml');
if (existsSync(latest)) {
  const text = readFileSync(latest, 'utf8');
  need(text.includes(`version: ${own.version}\n`), 'latest.yml names another version.');
  need(
    /^ {2}- url: \S+-Setup-\S+\n {4}sha512: \S+\n {4}size: \d+$/m.test(text),
    "latest.yml doesn't describe the installer.",
  );
}

// 6. How big it is.
const sizeOf = (target) =>
  // A Mac framework is full of links to its own parts.
  lstatSync(target).isDirectory()
    ? readdirSync(target).reduce((sum, name) => sum + sizeOf(path.join(target, name)), 0)
    : lstatSync(target).size;
console.log(`\n${own.productName} ${own.version} for ${mac ? 'macOS' : 'Windows'} ${arch}`);
for (const [name, target] of [
  ['installed', app],
  ['  our archive', archive],
  ['  beside it', path.join(resources, 'app.asar.unpacked')],
  ...readdirSync(release)
    .filter((file) => /\.(exe|zip|dmg)$/.test(file) && file.includes(arch))
    .map((file) => [file, path.join(release, file)]),
]) {
  console.log(`${mb(sizeOf(target))}  ${name}`);
}
if (problems.length > 0) {
  console.error(`\nNot right yet:\n${problems.map((p) => `  ${p}`).join('\n')}`);
  process.exit(1);
}
console.log('Everything that should be inside is, and nothing else.');

function lookAtWindows() {
  const app = path.join(release, arch === 'x64' ? 'win-unpacked' : `win-${arch}-unpacked`);
  const program = path.join(app, `${own.productName}.exe`);
  const parts = NtExecutableResource.from(NtExecutable.from(readFileSync(program), { ignoreCert: true }));
  const [version] = Resource.VersionInfo.fromEntries(parts.entries);
  const words =
    version?.getStringValues(version.getAllLanguagesForStringValues()[0] ?? { lang: 1033, codepage: 1200 }) ??
    {};
  need(words.ProductName === own.productName, `The program calls itself "${words.ProductName}".`);
  need(words.FileDescription === own.productName, `Task Manager would show "${words.FileDescription}".`);
  need(words.ProductVersion?.startsWith(own.version), `Its version says ${words.ProductVersion}.`);
  const icons = Resource.IconGroupEntry.fromEntries(parts.entries).flatMap((g) => g.icons);
  need(icons.length >= 6, `It has ${icons.length} icon sizes. Small and large ones are both needed.`);
  const seal = parts.entries.find((e) => e.type === 'INTEGRITY' && e.id === 'ELECTRONASAR');
  return {
    app,
    program,
    resources: path.join(app, 'resources'),
    seal: seal ? Buffer.from(seal.bin).toString() : '',
    signed: false,
  };
}
function lookAtMac() {
  const app = path.join(release, arch === 'x64' ? 'mac' : `mac-${arch}`, `${own.productName}.app`);
  const info = plist.parse(readFileSync(path.join(app, 'Contents/Info.plist'), 'utf8'));
  need(info.CFBundleName === own.productName, `The menu bar would show "${info.CFBundleName}".`);
  need(info.CFBundleShortVersionString === own.version, `Its version is ${info.CFBundleShortVersionString}.`);
  need(info.CFBundleIconFile === 'icon.icns', `Its icon is ${info.CFBundleIconFile}.`);
  need(
    info.CFBundleDocumentTypes?.some((type) => type.LSItemContentTypes?.includes('public.folder')),
    "Folders can't be dropped on its icon.",
  );
  const wrong = Object.entries(info).filter(
    ([name, reason]) => name.endsWith('UsageDescription') && !String(reason).includes(own.productName),
  );
  need(wrong.length === 0, `No reason of our own for ${wrong.map(([name]) => name).join(', ')}.`);
  need('NSDocumentsFolderUsageDescription' in info, "It can't say why it looks into Documents.");
  const framework = path.join(app, 'Contents/Frameworks/Electron Framework.framework/Resources');
  need(existsSync(path.join(framework, 'en.lproj/locale.pak')), 'It has no words, and stops while starting.');

  // Only a Mac can sign, and only a Mac can check it.
  let signed = false;
  if (process.platform === 'darwin') {
    const check = spawnSync('codesign', ['--verify', '--deep', '--strict', app], { encoding: 'utf8' });
    need(check.status === 0, `Its signature is broken: ${check.stderr.trim()}`);
    const { stderr } = spawnSync('codesign', ['-dv', app], { encoding: 'utf8' });
    signed = /TeamIdentifier=(?!not set)/.test(stderr);
    console.log(signed ? 'Signed with a certificate.' : 'Signed without a name.');
  }
  return {
    app,
    program: app,
    resources: path.join(app, 'Contents/Resources'),
    seal: info.ElectronAsarIntegrity?.['Resources/app.asar']?.hash ?? '',
    signed,
  };
}
