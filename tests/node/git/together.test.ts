import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, expect, it } from 'vitest';
import type { GitBusy } from '../../../src/shared';
import { cleanUp, codeOf, gitIn, globalSettings, newFolder, removeAll, type World, world } from './world';

afterEach(cleanUp);
afterAll(removeAll);

/** Two people with one server between them, which is a folder. */
async function withServer(files: Record<string, string> = { 'a.txt': 'a\n' }) {
  const server = newFolder('server.git');
  gitIn(server, ['init', '-q', '--bare', '-b', 'main']);
  const w = await world(files);
  await w.git.addRemote('origin', server);
  await w.git.push();
  const other = path.join(newFolder(), 'other');
  gitIn(path.dirname(other), ['clone', '-q', server, other]);
  const theirs = (file: string, text: string, title = `Theirs: ${file}`) => {
    writeFileSync(path.join(other, file), text);
    gitIn(other, ['add', '-A']);
    gitIn(other, ['commit', '-qm', title]);
    gitIn(other, ['push', '-q', 'origin', 'HEAD']);
  };
  return { w, server, other, theirs };
}
const commit = async (w: World, file: string, text: string, message = `Mine: ${file}`) => {
  w.write(file, text);
  await w.git.choose([file]);
  return w.git.commit({ message });
};

it('switches branches, takes open changes along or shelves them, and the timeline says so', async () => {
  const w = await world({ 'a.txt': 'a\n', 'b.txt': 'b\n' });
  await w.git.switchTo('menu', { create: true });
  await commit(w, 'a.txt', 'menu\n');
  w.write('b.txt', 'open\n');
  await w.git.switchTo('main');
  expect([w.read('a.txt'), w.read('b.txt')]).toEqual(['a\n', 'open\n']);
  w.write('a.txt', 'in the way\n');
  await expect(w.git.switchTo('menu')).rejects.toMatchObject({
    code: 'in-the-way',
    message: expect.stringContaining('a.txt'),
  });
  expect(w.read('a.txt')).toBe('in the way\n');
  w.write('fresh.txt', 'fresh\n');
  await w.git.switchTo('menu', { open: 'shelve' });
  expect(await w.ready()).toMatchObject({
    branch: 'menu',
    files: [],
    shelf: [{ title: 'Before switching to menu', files: 3 }],
  });
  expect(existsSync(path.join(w.root, 'fresh.txt'))).toBe(false);
  expect((await w.titles()).slice(0, 1)).toEqual(['Switched to branch menu']);
  await w.git.switchTo('main');
  const [shelved] = (await w.ready()).shelf;
  expect(await w.git.unshelve(shelved?.id as string)).toEqual({ clashes: [] });
  expect([w.read('a.txt'), w.read('fresh.txt')]).toEqual(['in the way\n', 'fresh\n']);
  expect((await w.ready()).shelf).toEqual([]);
  expect(await codeOf(w.git.switchTo('nowhere'))).toBe('no-branch');
  expect(await codeOf(w.git.switchTo('--orphan'))).toBe('bad-name');
  expect(await codeOf(w.git.switchTo('MENU', { create: true }))).toBe('taken');
});

it('refuses to remove a branch whose commits are nowhere else', async () => {
  const w = await world({ 'a.txt': 'a\n' });
  await w.git.switchTo('menu', { create: true });
  await commit(w, 'a.txt', '1\n');
  await commit(w, 'a.txt', '2\n');
  expect(await codeOf(w.git.removeBranch('menu'))).toBe('current');
  await w.git.renameBranch('menu', 'Menu');
  await w.git.switchTo('main');
  await expect(w.git.removeBranch('Menu')).rejects.toMatchObject({
    code: 'only-here',
    message: expect.stringMatching(/^2 commits/),
  });
  await w.git.tag('v1', 'Menu');
  await w.git.removeBranch('Menu');
  expect((await w.git.branches()).map((branch) => branch.name)).toEqual(['main']);
  expect((await w.git.log()).commits[0]).toMatchObject({ tags: ['v1'], title: 'Mine: a.txt' });
});

it('merges, shows clashes, settles them one by one and goes on', async () => {
  const w = await world({ 'a.txt': 'a\n', 'b.txt': 'b\n', 'c.txt': 'c\n', 'd.txt': 'd\n' });
  await w.git.switchTo('menu', { create: true });
  for (const file of ['a.txt', 'b.txt', 'c.txt']) w.write(file, 'theirs\n');
  w.sh('rm', '-q', 'd.txt');
  await w.git.commit({ message: 'Theirs', all: true });
  await w.git.switchTo('main');
  for (const file of ['a.txt', 'b.txt', 'c.txt', 'd.txt']) w.write(file, 'ours\n');
  await w.git.commit({ message: 'Ours', all: true });
  const { clashes } = await w.git.merge('menu');
  expect(clashes).toEqual(['a.txt', 'b.txt', 'c.txt', 'd.txt']);
  expect(await w.ready()).toMatchObject({ middle: { of: 'merge', theirs: 'menu' } });
  expect(await w.marks()).toMatchObject({ 'a.txt': 'both-changed', 'd.txt': 'they-removed' });
  expect(await codeOf(w.git.commit({ message: 'x' }))).toBe('clashes');
  expect(await codeOf(w.git.finish('go-on'))).toBe('clashes');
  expect(await codeOf(w.git.switchTo('menu'))).toBe('in-the-middle');
  expect(await codeOf(w.git.choose(['a.txt']))).toBe('marks');
  expect((await w.git.change('a.txt', 'open')).before).toBe('ours\n');
  await w.git.settle('a.txt', 'ours');
  await w.git.settle('b.txt', 'theirs');
  await w.git.settle('d.txt', 'theirs');
  expect(await codeOf(w.git.settle('c.txt', 'by-hand'))).toBe('marks');
  w.write('c.txt', 'both\n');
  await w.git.settle('c.txt', 'by-hand');
  expect(await w.git.finish('go-on')).toEqual({ clashes: [] });
  expect(['a.txt', 'b.txt', 'c.txt'].map(w.read)).toEqual(['ours\n', 'theirs\n', 'both\n']);
  expect(existsSync(path.join(w.root, 'd.txt'))).toBe(false);
  const { commits } = await w.git.log();
  expect(commits[0]?.parents).toHaveLength(2);
  expect((await w.git.show(commits[0]?.id as string)).files.map((file) => file.path)).toEqual([
    'b.txt',
    'c.txt',
    'd.txt',
  ]);
  expect(await codeOf(w.git.uncommit())).toBe('merge');
  expect(await w.titles()).toContain('Started bringing menu into main');
});

it('gives a merge up, and the timeline still has what was settled', async () => {
  const w = await world({ 'a.txt': 'a\n', 'open.txt': 'x\n' });
  await w.git.switchTo('menu', { create: true });
  await commit(w, 'a.txt', 'theirs\n');
  await w.git.switchTo('main');
  await commit(w, 'a.txt', 'ours\n');
  w.write('open.txt', 'open\n');
  await w.git.merge('menu');
  w.write('a.txt', 'hard work\n');
  await w.git.finish('give-up');
  expect([w.read('a.txt'), w.read('open.txt')]).toEqual(['ours\n', 'open\n']);
  expect((await w.ready()).middle).toBeUndefined();
  const { moments } = await w.project.history.list({});
  const before = moments.find((moment) => moment.title === 'Before giving up the merge');
  const plan = await w.project.history.planGoBack({
    momentId: before?.id as string,
    side: 'after',
    scope: { kind: 'project' },
  });
  await w.project.history.goBack(plan.id);
  expect(w.read('a.txt')).toBe('hard work\n');
});

it('takes a commit back out, also when that clashes', async () => {
  const w = await world({ 'a.txt': 'a\n' });
  const one = await commit(w, 'a.txt', 'b\n', 'Say b');
  expect(await w.git.revert(one.id)).toEqual({ clashes: [] });
  expect(w.read('a.txt')).toBe('a\n');
  expect((await w.titles())[0]).toBe('Took back "Say b"');
  await commit(w, 'a.txt', 'c\n');
  expect(await w.git.revert(one.id)).toEqual({ clashes: ['a.txt'] });
  expect(await w.ready()).toMatchObject({ middle: { of: 'revert', theirs: 'Say b' } });
  await w.git.finish('give-up');
  expect(w.read('a.txt')).toBe('c\n');
});

it('pushes, sees what others pushed, and pulls it in', async () => {
  const { w, theirs } = await withServer();
  expect(await w.ready()).toMatchObject({ upstream: 'origin/main', ahead: 0, behind: 0 });
  expect(await codeOf(w.git.uncommit())).toBe('shared');
  theirs('b.txt', 'b\n');
  await commit(w, 'a.txt', 'mine\n');
  await expect(w.git.push()).rejects.toMatchObject({ code: 'behind', hint: 'Pull first, then push again.' });
  await w.git.fetch();
  expect(await w.ready()).toMatchObject({ ahead: 1, behind: 1 });
  const { commits } = await w.git.log();
  expect(Object.fromEntries(commits.map((c) => [c.title, c.shared]))).toEqual({
    'Mine: a.txt': false,
    'Theirs: b.txt': true,
    First: true,
  });
  expect(await w.git.pull()).toEqual({ clashes: [] });
  expect(w.read('b.txt')).toBe('b\n');
  expect((await w.titles())[0]).toBe('Pulled from origin/main');
  await w.git.push();
  expect(await w.ready()).toMatchObject({ ahead: 0, behind: 0 });
  // A pull that clashes, with someone who prefers rebase: "ours" is still their own side.
  gitIn(w.top, ['config', 'pull.rebase', 'true']);
  gitIn(w.top, ['fetch', '-q']);
});

it('pulls with rebase when the person set that, and keeps "ours" theirs', async () => {
  const { w, theirs } = await withServer();
  gitIn(w.top, ['config', '--file', globalSettings, 'pull.rebase', 'true']);
  try {
    theirs('a.txt', 'server\n');
    await commit(w, 'a.txt', 'mine\n');
    expect(await w.git.pull()).toEqual({ clashes: ['a.txt'] });
    expect(await w.ready()).toMatchObject({
      middle: { of: 'rebase', step: 1, steps: 1, theirs: 'origin/main' },
    });
    expect((await w.git.change('a.txt', 'open')).before).toBe('mine\n');
    await w.git.settle('a.txt', 'ours');
    expect(await w.git.finish('go-on')).toEqual({ clashes: [] });
    expect(w.read('a.txt')).toBe('mine\n');
    expect(await w.ready()).toMatchObject({ branch: 'main', ahead: 1, behind: 0 });
  } finally {
    gitIn(w.top, ['config', '--file', globalSettings, '--unset', 'pull.rebase']);
  }
});

it('never replaces commits on the server that nobody here has seen', async () => {
  const { w, server, theirs } = await withServer();
  await commit(w, 'a.txt', 'b\n');
  await w.git.push();
  await w.git.commit({ message: 'Better words', again: true });
  expect(await codeOf(w.git.push())).toBe('behind');
  await w.git.push({ replace: true });
  expect(gitIn(server, ['log', '-1', '--format=%s']).trim()).toBe('Better words');
  const other = gitIn(server, ['rev-parse', 'main']).trim();
  // Someone pushes. We didn't look, or only fetched it.
  const theirClone = path.join(newFolder(), 'x');
  gitIn(path.dirname(theirClone), ['clone', '-q', server, theirClone]);
  gitIn(theirClone, ['commit', '-q', '--allow-empty', '-m', 'Precious']);
  gitIn(theirClone, ['push', '-q']);
  await w.git.commit({ message: 'Even better', again: true });
  expect(await codeOf(w.git.push({ replace: true }))).toBe('changed-there');
  await w.git.fetch();
  expect(await codeOf(w.git.push({ replace: true }))).toBe('changed-there');
  expect(gitIn(server, ['log', '-1', '--format=%s']).trim()).toBe('Precious');
  expect(other).toBeTruthy();
  void theirs;
});

it('makes a branch here from one on the server, and notices when that one is gone', async () => {
  const { w, other } = await withServer();
  gitIn(other, ['checkout', '-qb', 'feature/menu']);
  gitIn(other, ['push', '-q', '-u', 'origin', 'feature/menu']);
  await w.git.fetch();
  expect((await w.git.branches()).find((b) => b.remote)).toMatchObject({ name: 'origin/feature/menu' });
  await w.git.switchTo('origin/feature/menu');
  expect(await w.ready()).toMatchObject({ branch: 'feature/menu', upstream: 'origin/feature/menu' });
  gitIn(other, ['push', '-q', 'origin', '--delete', 'feature/menu']);
  await w.git.fetch();
  expect((await w.git.branches()).find((b) => b.current)).toMatchObject({ name: 'feature/menu', gone: true });
  expect(await codeOf(w.git.pull())).toBe('gone');
  await w.git.push();
  expect((await w.git.branches()).find((b) => b.current)).toMatchObject({ ahead: 0 });
});

it('says plainly when there is no server, no branch or no such place, and hides tokens', async () => {
  const w = await world({ 'a.txt': 'a\n' });
  expect(await codeOf(w.git.push())).toBe('no-server');
  expect(await codeOf(w.git.fetch())).toBe('no-server');
  expect(await codeOf(w.git.pull())).toBe('no-upstream');
  expect(await codeOf(w.git.addRemote('x', 'ext::sh -c whoami'))).toBe('bad-address');
  expect(await codeOf(w.git.addRemote('-x', '/tmp/x'))).toBe('bad-name');
  await w.git.addRemote('origin', 'https://me:ghp_abcdefghijklmnop1234@127.0.0.1:9/x.git');
  expect((await w.ready()).remotes).toEqual([{ name: 'origin', address: 'https://127.0.0.1:9/x.git' }]);
  const error = await w.git.fetch().catch((problem) => problem);
  expect(error.code).toBe('offline');
  expect(JSON.stringify([error.message, error.hint])).not.toContain('ghp_');
  await w.git.removeRemote('origin');
  await w.git.addRemote('origin', path.join(w.root, 'nothing-here'));
  expect(await codeOf(w.git.push())).toBe('no-such-server');
  w.sh('checkout', '-q', '--detach');
  expect(await w.ready()).toMatchObject({ branch: null, head: expect.any(String) });
  expect(await codeOf(w.git.push())).toBe('no-branch');
});

it('shelves everything, puts it back with what was chosen, and says how to get a dropped one back', async () => {
  const w = await world({ 'a.txt': 'a\n', 'b.txt': 'b\n' });
  w.write('a.txt', 'chosen\n');
  await w.git.choose(['a.txt']);
  w.write('b.txt', 'open\n');
  await w.git.shelve('Half a menu');
  expect(await w.ready()).toMatchObject({ files: [], shelf: [{ title: 'Half a menu', files: 2 }] });
  const id = (await w.ready()).shelf[0]?.id as string;
  await w.git.unshelve(id);
  expect(await w.marks()).toEqual({ 'a.txt': 'M.', 'b.txt': '.M' });
  await w.git.shelve();
  await commit(w, 'b.txt', 'other\n');
  const again = (await w.ready()).shelf[0];
  expect(again?.title).toBe('2 files on main');
  expect(await w.git.unshelve(again?.id as string)).toEqual({ clashes: ['b.txt'] });
  expect((await w.ready()).shelf).toHaveLength(1);
  await w.git.settle('b.txt', 'theirs');
  expect(w.read('b.txt')).toBe('open\n');
  await w.git.dropShelf(again?.id as string);
  expect((await w.ready()).shelf).toEqual([]);
  const [last] = (await w.project.history.list({})).moments;
  expect(last?.detail).toContain(`git stash apply ${again?.id}`);
});

it('shows progress, and stops a push with everything it started', async () => {
  const { w, server } = await withServer();
  const busy: Array<GitBusy | null> = [];
  w.emitter.on('git:busy', (now) => busy.push(now));
  if (process.platform !== 'win32') {
    writeFileSync(path.join(server, 'hooks/pre-receive'), '#!/bin/sh\nsleep 30\n', { mode: 0o755 });
    // A server in a folder here runs its scripts on this computer, so they need a yes like all the others.
    const state = await w.git.refresh();
    expect(state).toMatchObject({ kind: 'held', why: [expect.stringContaining('pre-receive')] });
    await w.git.trust();
    await commit(w, 'a.txt', 'b\n');
    const push = codeOf(w.git.push());
    await expect.poll(() => busy.at(-1)?.doing).toBe('push');
    // Choosing goes on meanwhile.
    w.write('a.txt', 'c\n');
    await w.git.choose(['a.txt']);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const began = Date.now();
    await w.git.cancel();
    expect(await push).toBe('cancelled');
    expect(Date.now() - began).toBeLessThan(5000);
    expect(busy.at(-1)).toBeNull();
  }
});

it('never writes over a file git was told to ignore, which nobody else has a copy of', async () => {
  const { w, theirs } = await withServer({ 'a.txt': 'a\n', 'old.env': 'old\n' });
  const mine = async (text: string) => {
    w.write('.env', text);
    w.write('.gitignore', '.env\nbuild/\n');
    w.write('build/out.txt', 'mine\n');
    await commit(w, '.gitignore', '.env\nbuild/\n');
  };
  await mine('KEY=mine\n');
  theirs('.env', 'KEY=theirs\n');
  const refused = {
    code: 'in-the-way',
    message: expect.stringMatching(/^\.env would be written over/),
  };
  await expect(w.git.pull()).rejects.toMatchObject(refused);
  await expect(w.git.merge('origin/main')).rejects.toMatchObject(refused);
  w.sh('config', 'pull.rebase', 'true');
  await expect(w.git.pull()).rejects.toMatchObject(refused);
  w.sh('config', 'pull.rebase', 'false');
  expect(await codeOf(w.git.switchTo('origin/main', { create: false }))).toBe('fine');
  expect(w.read('.env')).toBe('KEY=mine\n');
  // The same words on both sides are no loss.
  w.write('.env', 'KEY=theirs\n');
  expect(await w.git.pull()).toEqual({ clashes: [] });
  expect(w.read('build/out.txt')).toBe('mine\n');
  // Taken out of git and ignored. Taking that commit back would bring the old one.
  w.sh('rm', '-q', '--cached', '.env');
  w.sh('commit', '-qm', 'Not in git');
  w.write('.env', 'KEY=newer\n');
  await expect(w.git.revert('HEAD')).rejects.toMatchObject(refused);
  expect(w.read('.env')).toBe('KEY=newer\n');
});

it('leaves no notes for people who write merges by hand in the message', async () => {
  const w = await world({ 'a.txt': '1\n2\n3\n' });
  await w.git.switchTo('menu', { create: true });
  await commit(w, 'a.txt', '1\nmenu\n3\n');
  await w.git.switchTo('main');
  const mine = await commit(w, 'a.txt', '1\nmain\n3\n');
  expect(await w.git.merge('menu')).toEqual({ clashes: ['a.txt'] });
  await w.git.settle('a.txt', 'theirs');
  expect(await w.git.finish('go-on')).toEqual({ clashes: [] });
  expect(w.sh('log', '-1', '--format=%B').trim()).toBe("Merge branch 'menu'");
  await commit(w, 'a.txt', '1\nlater\n3\n');
  expect(await w.git.revert(mine.id)).toEqual({ clashes: ['a.txt'] });
  await w.git.settle('a.txt', 'ours');
  w.write('b.txt', 'b\n');
  await w.git.choose(['b.txt']);
  expect(await w.git.finish('go-on')).toEqual({ clashes: [] });
  expect(w.sh('log', '-1', '--format=%B')).not.toMatch(/#|Conflicts/);
});

it('says on the timeline how to get back the commits of a removed branch', async () => {
  const w = await world({ 'a.txt': 'a\n' });
  await w.git.switchTo('menu', { create: true });
  const { id } = await commit(w, 'a.txt', 'menu\n');
  await w.git.switchTo('main');
  expect(await codeOf(w.git.removeBranch('menu'))).toBe('only-here');
  await w.git.removeBranch('menu', true);
  const { moments } = await w.project.history.list({});
  expect(moments[0]).toMatchObject({ title: 'Removed branch menu, with 1 commit only it had' });
  expect(JSON.stringify(moments[0])).toContain(`git branch menu ${id}`);
});

it('puts the choice back when a commit is stopped, and never stops halfway through a switch', async () => {
  const w = await world({ 'a.txt': 'a\n', 'b.txt': 'b\n' });
  w.write('a.txt', '2\n');
  w.write('b.txt', '2\n');
  await w.git.choose(['a.txt']);
  if (process.platform !== 'win32') {
    writeFileSync(path.join(w.top, '.git/hooks/pre-commit'), '#!/bin/sh\nsleep 30\n', { mode: 0o755 });
    await w.git.refresh();
    await w.git.trust();
    const going = codeOf(w.git.commit({ message: 'Both', all: true }));
    await expect.poll(() => gitIn(w.top, ['diff', '--cached', '--name-only']).split('\n').length).toBe(3);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await w.git.cancel();
    expect(await going).toBe('cancelled');
    expect(await w.marks()).toEqual({ 'a.txt': 'M.', 'b.txt': '.M' });
    writeFileSync(path.join(w.top, '.git/hooks/pre-commit'), '#!/bin/sh\n', { mode: 0o755 });
    writeFileSync(path.join(w.top, '.git/hooks/post-checkout'), '#!/bin/sh\nsleep 1\n', { mode: 0o755 });
    await w.git.refresh();
    await w.git.trust();
    const busy = new Promise((resolve) => w.emitter.on('git:busy', (now) => now && resolve(now)));
    const change = codeOf(w.git.switchTo('menu', { create: true, open: 'take' }));
    await busy;
    await expect.poll(() => gitIn(w.top, ['branch', '--show-current'])).toBe('menu\n');
    await w.git.cancel();
    expect(await change).toBe('fine');
  }
});

it('looks on the server by itself when it may, and says when any branch or tag moved', async () => {
  let may = false;
  const server = newFolder('server.git');
  gitIn(server, ['init', '-q', '--bare', '-b', 'main']);
  const w = await world({ 'a.txt': 'a\n' }, { parts: { mayFetch: () => may, fetchEvery: 60 } });
  w.sh('remote', 'add', 'origin', server);
  w.sh('push', '-qu', 'origin', 'main');
  const other = path.join(newFolder(), 'other');
  gitIn(path.dirname(other), ['clone', '-q', server, other]);
  gitIn(other, ['commit', '-q', '--allow-empty', '-m', 'Theirs']);
  gitIn(other, ['push', '-q']);
  const busy: unknown[] = [];
  w.emitter.on('git:busy', (now) => busy.push(now));
  const first = await w.ready();
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect((await w.ready()).behind).toBe(0);
  may = true;
  await expect.poll(() => w.states.at(-1)).toMatchObject({ kind: 'ready', behind: 1 });
  expect(busy).toEqual([]);
  const { names, version } = await w.ready();
  expect(names).not.toBe(first.names);
  await w.git.tag('v1', 'HEAD');
  const tagged = await w.ready();
  expect(tagged.names).not.toBe(names);
  expect(tagged.version).toBeGreaterThan(version);
});
