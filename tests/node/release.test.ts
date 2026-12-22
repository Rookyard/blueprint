/** `scripts/release.mjs` against a pretend GitHub: a small program called `gh` that remembers. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import own from '../../package.json';

const root = path.resolve(import.meta.dirname, '../..');
const { version } = own;
let folder: string;
let state: string;

/** What `gh` is asked for by the script, and nothing else. */
const GH = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const state = ${'process.env.GH_STATE'};
const all = JSON.parse(fs.readFileSync(state, 'utf8'));
const args = process.argv.slice(2);
const done = (out) => { fs.writeFileSync(state, JSON.stringify(all)); console.log(JSON.stringify(out)); };
if (args[0] === 'release' && args[1] === 'upload') {
  const release = all.find((r) => r.tag_name === args[2]);
  const name = path.basename(args[3]);
  release.assets = release.assets.filter((a) => a.name !== name);
  release.assets.push({ name, state: 'uploaded', size: fs.statSync(args[3]).size, updated_at: new Date().toISOString(), browser_download_url: 'https://github.com/x/' + name });
  done(null);
} else if (args.includes('-X')) {
  const fields = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (fields.target_commitish === 'refused') { console.error('403'); process.exit(1); }
  let release = args.includes('PATCH') && all.find((r) => args.some((a) => a.endsWith('/' + r.id)));
  if (!release) all.push((release = { id: all.length + 1, assets: [], html_url: 'https://github.com/x/draft' }));
  done(Object.assign(release, fields));
} else done(all);
`;
const run = (command: string, env: NodeJS.ProcessEnv = {}) => {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [path.join(root, 'scripts/release.mjs'), ...command.split(' ')],
    {
      encoding: 'utf8',
      env: {
        PATH: `${folder}${path.delimiter}${process.env.PATH}`,
        GH_STATE: state,
        GITHUB_REPOSITORY: 'Rookyard/blueprint',
        GITHUB_SHA: 'abc',
        RELEASE_FOLDER: path.join(folder, 'release'),
        ...env,
      },
    },
  );
  return { ok: status === 0, says: stdout + stderr };
};
const github = async () => JSON.parse(await readFile(state, 'utf8'));
async function built(feed: string, names: string[], listed = names) {
  await rm(path.join(folder, 'release'), { recursive: true, force: true });
  await mkdir(path.join(folder, 'release'));
  for (const name of names) await writeFile(path.join(folder, 'release', name), `bytes of ${name}`);
  const files = listed.map((name) => {
    const bytes = Buffer.from(`bytes of ${name}`);
    const sum = createHash('sha512').update(bytes).digest('base64');
    return `  - url: ${name}\n    sha512: ${sum}\n    size: ${bytes.length}\n`;
  });
  await writeFile(path.join(folder, 'release', feed), `version: ${version}\nfiles:\n${files.join('')}`);
}
const setup = `Blueprint-Setup-${version}-x64.exe`;
const portable = `Blueprint-Portable-${version}-x64.zip`;
const mac = ['arm64', 'x64'].flatMap((a) => ['dmg', 'zip'].map((e) => `Blueprint-${version}-${a}.${e}`));

beforeEach(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'blueprint-release-'));
  state = path.join(folder, 'state.json');
  await writeFile(state, '[]');
  await writeFile(path.join(folder, 'gh'), GH);
  await chmod(path.join(folder, 'gh'), 0o755);
});
afterEach(() => rm(folder, { recursive: true, force: true }));

// Windows doesn't start a program without an ending, and the draft is made on Linux.
it.skipIf(process.platform === 'win32')('fills one draft, again and again, and never publishes', async () => {
  expect(run('begin').ok).toBe(true);
  // GitHub may refuse the commit. Then the draft is made without it.
  expect(run('begin', { GITHUB_SHA: 'refused' }).ok).toBe(true);
  expect(await github()).toMatchObject([{ tag_name: `v${version}`, draft: true }]);
  expect(await github()).toHaveLength(1);

  await built('latest.yml', [setup, portable], [setup]);
  expect(run('add windows').ok).toBe(true);
  const half = run('check');
  expect(half.ok).toBe(false);
  expect(half.says).toContain('macOS: the disk image for Apple silicon');
  expect(half.says).not.toContain('Windows:');

  await built('latest-mac.yml', mac, mac);
  expect(run('add mac').ok).toBe(true);
  expect(run('check')).toMatchObject({ ok: true });
  const late = run('check', { RUN_BEGAN: new Date(Date.now() + 60_000).toISOString() });
  expect(late.ok).toBe(false);
  expect(late.says).toContain('From an earlier run');
  expect((await github())[0].draft).toBe(true);
});

it.skipIf(process.platform === 'win32')(
  'sends what came out, but not a list that is wrong about it',
  async () => {
    run('begin');
    await built('latest.yml', [setup, portable], [setup]);
    await writeFile(path.join(folder, 'release', setup), 'something else');
    const added = run('add windows');
    expect(added.ok).toBe(false);
    expect(added.says).toContain("isn't what latest.yml says");
    const names = (await github())[0].assets.map((a: { name: string }) => a.name);
    expect(names.sort()).toEqual([portable, setup].sort());
  },
);

it.skipIf(process.platform === 'win32')('leaves a published version and a wrong tag alone', async () => {
  expect(run('begin', { GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'v99.0.0' }).ok).toBe(false);
  const out = [{ id: 1, tag_name: `v${version}`, draft: false, assets: [] }];
  await writeFile(state, JSON.stringify(out));
  expect(run('begin').says).toContain('is out already');
  expect(await github()).toEqual(out);
});
