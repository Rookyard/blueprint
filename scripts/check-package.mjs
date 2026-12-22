/**
 * Looks inside what was just packaged and stops when something is missing, unwanted or unlocked.
 *   node scripts/check-package.mjs [x64|arm64]
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { extractFile, getRawHeader, listPackage } from '@electron/asar';
import { FuseV1Options, getCurrentFuseWire } from '@electron/fuses';
import { NtExecutable, NtExecutableResource, Resource } from 'resedit';

const arch = process.argv[2] ?? 'x64';
const root = path.resolve(import.meta.dirname, '..');
const release = path.join(root, 'release');
const app = path.join(release, arch === 'x64' ? 'win-unpacked' : `win-${arch}-unpacked`);
const own = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
if (process.env.BLUEPRINT_VERSION) own.version = process.env.BLUEPRINT_VERSION;
const problems = [];
const need = (ok, problem) => ok || problems.push(problem);
const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1).padStart(7)} MB`;

// 1. The program itself: name, version and icon.
const exe = path.join(app, `${own.productName}.exe`);
const resources = NtExecutableResource.from(NtExecutable.from(readFileSync(exe), { ignoreCert: true }));
const [version] = Resource.VersionInfo.fromEntries(resources.entries);
const words =
  version?.getStringValues(version.getAllLanguagesForStringValues()[0] ?? { lang: 1033, codepage: 1200 }) ??
  {};
need(words.ProductName === own.productName, `The program calls itself "${words.ProductName}".`);
need(words.FileDescription === own.productName, `Task Manager would show "${words.FileDescription}".`);
need(words.ProductVersion?.startsWith(own.version), `Its version says ${words.ProductVersion}.`);
const icons = Resource.IconGroupEntry.fromEntries(resources.entries).flatMap((g) => g.icons);
need(icons.length >= 6, `It has ${icons.length} icon sizes. Small and large ones are both needed.`);

// 2. The locks.
const wire = await getCurrentFuseWire(exe);
const on = (fuse) => wire[fuse] === 49;
const locks = {
  RunAsNode: true,
  EnableCookieEncryption: true,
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
const seal = resources.entries.find((e) => e.type === 'INTEGRITY' && e.id === 'ELECTRONASAR');
const { headerString } = getRawHeader(path.join(app, 'resources/app.asar'));
const sum = createHash('sha256').update(headerString).digest('hex');
need(seal && Buffer.from(seal.bin).toString().includes(sum), "The program wouldn't recognize its own code.");

// 3. What's in the archive, and what must not be.
const archive = path.join(app, 'resources/app.asar');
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
const pty = `resources/app.asar.unpacked/node_modules/node-pty/prebuilds/win32-${arch}`;
for (const file of [
  `${pty}/conpty.node`,
  `${pty}/conpty/conpty.dll`,
  `${pty}/conpty/OpenConsole.exe`,
  `${pty}/pty.node`,
  `${pty}/winpty.dll`,
  `${pty}/winpty-agent.exe`,
  'resources/sample/kettle/package.json',
  'resources/sample/kettle/gitignore.txt',
  'resources/THIRD-PARTY-NOTICES.txt',
  'LICENSES.chromium.html',
]) {
  need(existsSync(path.join(app, file)), `${file} is missing.`);
}

// 5. Where it looks for new versions. A key in here would be everybody's.
const feed = path.join(app, 'resources/app-update.yml');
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
  statSync(target).isDirectory()
    ? readdirSync(target).reduce((sum, name) => sum + sizeOf(path.join(target, name)), 0)
    : statSync(target).size;
console.log(`\n${own.productName} ${own.version} for Windows ${arch}`);
for (const [name, target] of [
  ['installed', app],
  ['  our archive', archive],
  ['  beside it', path.join(app, 'resources/app.asar.unpacked')],
  ...readdirSync(release)
    .filter((file) => /\.(exe|zip)$/.test(file))
    .map((file) => [file, path.join(release, file)]),
]) {
  console.log(`${mb(sizeOf(target))}  ${name}`);
}
if (problems.length > 0) {
  console.error(`\nNot right yet:\n${problems.map((p) => `  ${p}`).join('\n')}`);
  process.exit(1);
}
console.log('Everything that should be inside is, and nothing else.');
