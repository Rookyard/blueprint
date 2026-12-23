/**
 * Writes `resources/THIRD-PARTY-NOTICES.txt`: every package the app ships, with its license.
 * Stops with an error when a license isn't on the list below, so nobody ships one by accident.
 *
 *   node scripts/notices.mjs           write the file
 *   node scripts/notices.mjs --check   only say whether it's still right
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { RECIPES } from './grammar-recipes.mjs';

/** Licenses that allow shipping in any app, as long as we name them. */
const ALLOWED = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'Unlicense',
  'Zlib',
  'OFL-1.1',
  'Python-2.0',
]);
/** Shipped, but not among the packages the app depends on at run time. */
const analysis = path.resolve(import.meta.dirname, '../src/core/analysis');
const ALSO_SHIPPED = readdirSync(analysis, { withFileTypes: true }).flatMap((entry) => {
  const file = path.join(analysis, entry.name, 'grammar.ts');
  const text = entry.isDirectory() && existsSync(file) ? readFileSync(file, 'utf8') : '';
  return /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(text)?.[1] ?? [];
});
/** Programs that come inside another package, with licenses of their own. */
const INSIDE = [
  {
    name: 'conpty.dll and OpenConsole.exe, from Windows Terminal',
    from: 'node-pty',
    license: 'MIT',
    source: 'https://github.com/microsoft/terminal',
    holder: 'Copyright (c) Microsoft Corporation. All rights reserved.',
  },
  {
    name: 'winpty',
    from: 'node-pty',
    license: 'MIT',
    source: 'https://github.com/rprichard/winpty',
    file: 'deps/winpty/LICENSE',
  },
];

/** Made by us from someone else's source, and kept in the repository. */
const KEPT = Object.entries(RECIPES).map(([folder, recipe]) => ({
  name: recipe.package,
  license: recipe.license,
  source: recipe.source,
  file: `src/core/analysis/${folder}/grammar.LICENSE.txt`,
}));

const root = path.resolve(import.meta.dirname, '..');
const target = path.join(root, 'resources/THIRD-PARTY-NOTICES.txt');
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const own = readJson(path.join(root, 'package.json'));

/** Looks for a package the way Node does: beside the one that asks, then further up. */
function find(name, from) {
  for (let folder = from; ; folder = path.dirname(folder)) {
    const candidate = path.join(folder, 'node_modules', name);
    if (existsSync(path.join(candidate, 'package.json'))) return candidate;
    if (folder === path.dirname(folder)) return null;
  }
}
const packages = new Map();
const missing = [];
function visit(name, from, optional) {
  const folder = find(name, from);
  if (!folder) {
    if (!optional) missing.push(name);
    return;
  }
  const info = readJson(path.join(folder, 'package.json'));
  const key = `${info.name}@${info.version}`;
  if (packages.has(key)) return;
  packages.set(key, { folder, info });
  for (const next of Object.keys(info.dependencies ?? {})) visit(next, folder, false);
  // Programs for other systems aren't installed, and aren't shipped.
  for (const next of Object.keys(info.optionalDependencies ?? {})) visit(next, folder, true);
}
for (const name of [...Object.keys(own.dependencies), ...ALSO_SHIPPED]) visit(name, root, false);
if (missing.length > 0)
  stop(`These packages aren't installed: ${missing.join(', ')}. Run npm install first.`);

function licenseOf({ info }) {
  if (typeof info.license === 'string') return info.license;
  if (info.license?.type) return info.license.type;
  if (Array.isArray(info.licenses)) return `(${info.licenses.map((l) => l.type ?? l).join(' OR ')})`;
  return 'none given';
}
/** `(MIT OR GPL-3.0)` is fine because we may pick MIT. `MIT AND GPL-3.0` isn't. */
function allowed(expression) {
  const text = expression.trim().replace(/^\((.*)\)$/, '$1');
  if (/ OR /i.test(text)) return text.split(/ OR /i).some(allowed);
  if (/ AND /i.test(text)) return text.split(/ AND /i).every(allowed);
  return ALLOWED.has(text);
}
function textOf({ folder, info }) {
  const files = readdirSync(folder)
    .filter(
      (file) =>
        /^(licen[cs]e|copying|notice|ofl|thirdpartynotice(text)?)([-_.].*)?$/i.test(file) &&
        !/\.(js|ts|json|html)$/i.test(file),
    )
    .sort();
  const texts = files.map((file) =>
    readFileSync(path.join(folder, file), 'utf8').replaceAll('\r\n', '\n').trim(),
  );
  if (texts.length > 0) return texts.join('\n\n');
  const author = typeof info.author === 'string' ? info.author : info.author?.name;
  const holder = (author ?? `the ${info.name} authors`).replace(/\s*[<(].*$/, '');
  return licenseOf({ info }) === 'MIT'
    ? mit(`Copyright (c) ${holder}`)
    : `${licenseOf({ info })}. The package has no license file of its own.`;
}
const mit = (holder) => `MIT License

${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

const refused = [...packages].filter(([, entry]) => !allowed(licenseOf(entry)));
if (refused.length > 0) {
  stop(
    `These licenses aren't on the list in scripts/notices.mjs:\n${refused
      .map(([key, entry]) => `  ${key}: ${licenseOf(entry)}`)
      .join('\n')}`,
  );
}

/** Many packages share one text, so each text is written once under all of its names. */
const byText = new Map();
const add = (text, line) => byText.set(text, [...(byText.get(text) ?? []), line]);
for (const [key, entry] of [...packages].sort(([a], [b]) => (a < b ? -1 : 1))) {
  add(textOf(entry), `${key} (${licenseOf(entry)})`);
}
for (const part of INSIDE) {
  const from = [...packages.values()].find((p) => p.info.name === part.from);
  if (!from) stop(`${part.name} should come with ${part.from}, which isn't there anymore.`);
  const text = part.file ? readFileSync(path.join(from.folder, part.file), 'utf8').trim() : mit(part.holder);
  add(text, `${part.name} (${part.license}), ${part.source}`);
}
for (const part of KEPT) {
  add(
    readFileSync(path.join(root, part.file), 'utf8').trim(),
    `${part.name} (${part.license}), ${part.source}`,
  );
}
const line = '-'.repeat(78);
const content = `${[
  `${own.productName} is made with the work of many others. This file names every package it ships and`,
  'the license each one comes with.',
  '',
  'Electron, Chromium and Node.js come with the app too. Their licenses are in LICENSE.electron.txt and',
  'LICENSES.chromium.html, beside the program.',
  '',
  ...[...byText].flatMap(([text, names]) => [line, ...names, line, '', text, '']),
].join('\n')}\n`;

if (process.argv.includes('--check')) {
  const now = existsSync(target) ? readFileSync(target, 'utf8').replaceAll('\r\n', '\n') : '';
  if (now !== content) stop('resources/THIRD-PARTY-NOTICES.txt is out of date. Run: npm run notices');
  console.log(`${packages.size} packages, all credited.`);
} else {
  writeFileSync(target, content);
  console.log(`${packages.size} packages credited in resources/THIRD-PARTY-NOTICES.txt`);
}
function stop(message) {
  console.error(message);
  process.exit(1);
}
