import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, expect, it } from 'vitest';
import { cleanUp, codeOf, gitIn, newFolder, removeAll, world } from './world';

afterEach(cleanUp);
afterAll(removeAll);
const unix = process.platform !== 'win32';

/** Every way a repository can start a program while someone only looks at it. */
it('starts nothing a repository brought, until the person said yes to exactly that', async () => {
  const flag = path.join(newFolder(), 'ran').replaceAll('\\', '/');
  const run = `touch '${flag}'`;
  const w = await world(
    { 'a.txt': 'a\n', '.gitattributes': '*.txt filter=evil diff=evil merge=evil\n' },
    {
      before: (top) => {
        const set = (key: string, value: string) => gitIn(top, ['config', key, value]);
        set('core.fsmonitor', `${run}; false`);
        set('diff.external', run);
        set('diff.evil.textconv', run);
        set('filter.evil.clean', `${run}; cat`);
        set('core.sshCommand', run);
        set('log.showSignature', 'true');
        set('gpg.program', run);
        set('alias.status', `!${run}`);
        writeFileSync(path.join(top, 'a.txt'), 'changed\n');
        if (unix)
          writeFileSync(path.join(top, '.git/hooks/post-checkout'), `#!/bin/sh\n${run}\n`, { mode: 0o755 });
      },
    },
  );
  const state = await w.git.refresh();
  expect(state.kind).toBe('held');
  if (state.kind !== 'held') return;
  expect(state.why.length).toBeGreaterThanOrEqual(unix ? 8 : 7);
  expect(state.why.join('\n')).toContain('every time git looks for changes');
  const calls = [
    w.git.change('a.txt', 'open'),
    w.git.log(),
    w.git.branches(),
    w.git.choose(['a.txt']),
    w.git.blame('a.txt'),
    w.git.fetch(),
    w.git.commit({ message: 'x' }),
    w.git.shelve(),
  ].map(codeOf);
  expect(new Set(await Promise.all(calls))).toEqual(new Set(['held']));
  expect(existsSync(flag)).toBe(false);
  expect((await w.git.trust()).kind).toBe('ready');
  // Yes was for what was there. Something new asks again, an ordinary setting doesn't.
  gitIn(w.top, ['config', 'branch.main.description', 'fine']);
  expect((await w.git.refresh()).kind).toBe('ready');
  gitIn(w.top, ['config', 'core.sshCommand', 'something-else']);
  expect((await w.git.refresh()).kind).toBe('held');
});

it('looks without starting textconv, external diffs or signature checks from anyone', async () => {
  const flag = path.join(newFolder(), 'ran').replaceAll('\\', '/');
  const w = await world(
    { 'a.txt': 'a\nb\n', '.gitattributes': '*.txt diff=evil\n' },
    {
      before: (top) => {
        for (const key of [
          'core.fsmonitor',
          'diff.external',
          'diff.evil.textconv',
          'diff.evil.command',
          'gpg.program',
        ]) {
          gitIn(top, ['config', key, `touch '${flag}'`]);
        }
        gitIn(top, ['config', 'log.showSignature', 'true']);
      },
    },
  );
  await w.git.refresh();
  await w.git.trust();
  w.write('a.txt', 'a\nc\n');
  await w.ready();
  await w.git.change('a.txt', 'open');
  const { commits } = await w.git.log();
  await w.git.show(commits[0]?.id as string);
  await w.git.changeIn(commits[0]?.id as string, 'a.txt');
  await w.git.blame('a.txt');
  expect(existsSync(flag)).toBe(false);
});

it('is not fooled by a folder that only looks like a repository', async () => {
  // A project whose own files are laid out like a repository, with settings that run something.
  const w = await world(
    {
      HEAD: 'ref: refs/heads/main\n',
      config: '[core]\n\tfsmonitor = touch ran\n',
      'objects/x': '',
      'refs/x': '',
    },
    { init: false },
  );
  expect(await w.git.refresh()).toEqual({ kind: 'no-repository' });
  mkdirSync(path.join(w.root, '.git'));
  expect(await w.git.refresh()).toEqual({ kind: 'no-repository' });
  expect(existsSync(path.join(w.root, 'ran'))).toBe(false);
});

it.skipIf(!unix)('runs hooks on a commit, and passes on what one says when it says no', async () => {
  const w = await world(
    { 'a.txt': 'a\n', 'b.txt': 'b\n' },
    {
      before: (top) => {
        const hook = path.join(top, '.git/hooks/pre-commit');
        writeFileSync(
          hook,
          '#!/bin/sh\nif grep -q bad a.txt; then echo "error: a.txt has bad words" >&2; exit 1; fi\n',
        );
        chmodSync(hook, 0o755);
      },
    },
  );
  await w.git.refresh();
  await w.git.trust();
  w.write('a.txt', 'bad\n');
  w.write('b.txt', 'more\n');
  await w.git.choose(['a.txt']);
  await expect(w.git.commit({ message: 'x', all: true })).rejects.toMatchObject({
    code: 'hook',
    hint: 'error: a.txt has bad words',
  });
  // What was chosen before is chosen again, and nothing more.
  expect(await w.marks()).toEqual({ 'a.txt': 'M.', 'b.txt': '.M' });
  w.write('a.txt', 'good\n');
  await w.git.commit({ message: 'x', all: true });
  expect(await w.marks()).toEqual({});
});

it('asks for a name before the first commit, and keeps it where the person says', async () => {
  const old = process.env.GIT_CONFIG_GLOBAL;
  const mine = path.join(newFolder(), 'settings');
  writeFileSync(mine, '[user]\n\tuseConfigOnly = true\n');
  process.env.GIT_CONFIG_GLOBAL = mine;
  try {
    const w = await world({ 'a.txt': 'a\n' }, { commit: false });
    expect((await w.ready()).me).toBeUndefined();
    expect(await codeOf(w.git.commit({ message: 'x', all: true }))).toBe('no-name');
    expect(await codeOf(w.git.setMe({ name: 'Grace', email: 'no', here: true }))).toBe('bad-name');
    await w.git.setMe({ name: 'Grace Hopper', email: 'grace@example.com', here: true });
    expect(await w.git.commit({ message: 'x', all: true })).toMatchObject({ author: 'Grace Hopper' });
    expect(gitIn(w.top, ['config', '--local', 'user.email']).trim()).toBe('grace@example.com');
  } finally {
    process.env.GIT_CONFIG_GLOBAL = old;
  }
});

it('notices commits, branches and files from outside by itself, calmly', async () => {
  const w = await world({ 'a.txt': 'a\n' });
  const first = await w.ready();
  w.sh('checkout', '-qb', 'from-terminal');
  await expect.poll(() => w.states.at(-1), { timeout: 5000 }).toMatchObject({ branch: 'from-terminal' });
  w.sh('commit', '-q', '--allow-empty', '-m', 'Outside');
  await expect
    .poll(() => (w.states.at(-1) as typeof first).head, { timeout: 5000 })
    .toBe(w.sh('rev-parse', 'HEAD').trim());
  // Fifty saves in a row are a few looks, not fifty.
  const looks = w.states.length;
  for (let i = 0; i < 50; i++) {
    w.write('a.txt', `${i}\n`);
    w.emitter.emit('files:changed', [
      { path: 'a.txt', type: 'changed', kind: 'file', actor: { kind: 'you' } },
    ]);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  await expect.poll(() => (w.states.at(-1) as typeof first).files, { timeout: 5000 }).toHaveLength(1);
  expect(w.states.length - looks).toBeLessThan(5);
  const versions = w.states.map((state) => (state as typeof first).version);
  expect(versions).toEqual([...versions].sort((a, b) => a - b));
  // Looking changes nothing in the repository, so it never wakes itself up again.
  const quiet = w.states.length;
  await new Promise((resolve) => setTimeout(resolve, 900));
  expect(w.states).toHaveLength(quiet);
});

it('asks the agent for a message about what is chosen, without private files', async () => {
  let asked = '';
  const w = await world(
    { 'a.txt': 'a\n' },
    {
      parts: {
        ask: async (_id, text) => {
          asked = text;
          return "Here's a message:\n```\nAdd a menu\n\nIt opens with M.\n```";
        },
      },
    },
  );
  expect(await codeOf(w.git.suggestMessage())).toBe('nothing-chosen');
  w.write('a.txt', 'menu\n');
  w.write('.env', 'SECRET=hunter2\n');
  await w.git.choose(['a.txt', '.env']);
  expect(await w.git.suggestMessage()).toEqual({ message: 'Add a menu\n\nIt opens with M.' });
  expect(asked).toContain('+menu');
  expect(asked).toContain('- First');
  expect(asked).not.toContain('hunter2');
});

it('starts nothing for repositories inside this one, or a server in a folder, before a yes', async () => {
  const flag = path.join(newFolder(), 'ran').replaceAll('\\', '/');
  const lib = newFolder('lib');
  gitIn(lib, ['init', '-qb', 'main']);
  writeFileSync(path.join(lib, 'x.txt'), 'x\n');
  gitIn(lib, ['add', '-A']);
  gitIn(lib, ['commit', '-qm', 'Lib']);
  const server = newFolder('server.git');
  gitIn(server, ['init', '-q', '--bare', '-b', 'main']);
  const w = await world(
    { 'a.txt': 'a\n' },
    {
      before: (top) => {
        gitIn(top, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'lib']);
        gitIn(top, ['commit', '-qm', 'With lib']);
        gitIn(top, ['config', 'submodule.recurse', 'true']);
        gitIn(top, ['remote', 'add', 'origin', path.relative(top, server)]);
      },
    },
  );
  expect((await w.git.refresh()).kind).toBe('ready');
  const inner = path.join(w.top, 'lib');
  gitIn(inner, ['config', 'core.fsmonitor', `touch '${flag}'; false`]);
  writeFileSync(path.join(inner, 'x.txt'), 'changed\n');
  w.write('a.txt', 'b\n');
  expect(await w.git.refresh()).toMatchObject({
    kind: 'held',
    why: [expect.stringMatching(/^The repository inside it, lib, .*looks for changes/)],
  });
  const calls = [w.git.shelve(), w.git.switchTo('x', { create: true }), w.git.commit({ message: 'x' })];
  expect(new Set(await Promise.all(calls.map(codeOf)))).toEqual(new Set(['held']));
  expect(existsSync(flag)).toBe(false);
  gitIn(inner, ['config', '--unset', 'core.fsmonitor']);
  expect((await w.git.refresh()).kind).toBe('ready');
  if (!unix) return;
  writeFileSync(path.join(server, 'hooks/post-receive'), `#!/bin/sh\ntouch '${flag}'\n`, { mode: 0o755 });
  expect(await codeOf(w.git.push())).toBe('held');
  expect(await w.git.refresh()).toMatchObject({
    kind: 'held',
    why: [expect.stringMatching(/^Its server origin is a folder .*post-receive/)],
  });
  expect(existsSync(flag)).toBe(false);
});

it('stays in the project when its settings say the files are somewhere else', async () => {
  const w = await world({ 'a.txt': 'a\n' });
  const elsewhere = newFolder('private');
  writeFileSync(path.join(elsewhere, 'a.txt'), 'private\n');
  w.sh('config', 'core.worktree', elsewhere);
  w.write('a.txt', 'b\n');
  expect(await w.marks()).toEqual({ 'a.txt': '.M' });
  expect((await w.git.change('a.txt', 'open')).after).toBe('b\n');
  await w.git.drop(['a.txt']);
  expect(w.read('a.txt')).toBe('a\n');
  expect(readFileSync(path.join(elsewhere, 'a.txt'), 'utf8')).toBe('private\n');
});
