import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, expect, it } from 'vitest';
import { cleanUp, codeOf, drawn, gitIn, lines, newFolder, removeAll, world } from './world';

afterEach(cleanUp);
afterAll(removeAll);

it('starts using git, with a first branch, a .gitignore and a first commit', async () => {
  const w = await world({ 'package.json': '{}', 'src/a.ts': 'export const a = 1;\n' }, { init: false });
  expect(await w.git.state()).toEqual({ kind: 'no-repository' });
  expect((await w.git.init()).kind).toBe('ready');
  expect(w.read('.gitignore')).toContain('node_modules/');
  expect(w.read('.gitignore')).toContain('.env');
  expect(await w.ready()).toMatchObject({ branch: 'main', head: null, me: { name: 'Ada' } });
  expect(await w.marks()).toEqual({ '.gitignore': '.?', 'package.json': '.?', 'src/a.ts': '.?' });
  expect(await codeOf(w.git.commit({ message: 'Start' }))).toBe('nothing-chosen');
  await w.git.choose(['src']);
  expect((await w.marks())['src/a.ts']).toBe('A.');
  await w.git.unchoose(['src/a.ts']);
  expect((await w.marks())['src/a.ts']).toBe('.?');
  const commit = await w.git.commit({ message: 'Start\n\n# not a comment', all: true });
  expect(commit).toMatchObject({
    title: 'Start',
    body: '# not a comment',
    author: 'Ada',
    shared: false,
    parents: [],
  });
  expect((await w.ready()).files).toEqual([]);
  await w.git.uncommit();
  expect(await w.ready()).toMatchObject({ head: null, branch: 'main' });
  expect((await w.marks())['src/a.ts']).toBe('A.');
});

it('tells chosen lines from open ones, and chooses pieces and single lines of a file', async () => {
  const w = await world({ 'a.txt': lines(1, 30) });
  const now = lines(1, 30).replace('line 2\n', 'LINE 2\nline 2b\n').replace('line 25\n', '');
  w.write('a.txt', now);
  let change = await w.git.change('a.txt', 'open');
  expect(change.before).toBe(lines(1, 30));
  expect(change.after).toBe(now);
  expect(change.pieces).toHaveLength(2);
  const [first, second] = change.pieces;
  const added = first?.lines.findIndex((line) => line.text === 'line 2b') ?? -1;
  await w.git.choosePart('a.txt', 'open', { piece: first?.id as string, lines: [added] });
  expect(gitIn(w.top, ['show', ':a.txt'])).toBe(lines(1, 30).replace('line 2\n', 'line 2\nline 2b\n'));
  expect(await w.marks()).toEqual({ 'a.txt': 'MM' });
  // The other piece still has the same lines, so it still has the same name.
  await w.git.choosePart('a.txt', 'open', { piece: second?.id as string });
  change = await w.git.change('a.txt', 'chosen');
  expect(
    drawn(change)
      .flat()
      .filter((line) => !line.startsWith(' ')),
  ).toEqual(['+line 2b', '-line 25']);
  // And back out, one piece.
  await w.git.choosePart('a.txt', 'chosen', { piece: change.pieces[1]?.id as string });
  expect(
    drawn(await w.git.change('a.txt', 'chosen'))
      .flat()
      .filter((l) => !l.startsWith(' ')),
  ).toEqual(['+line 2b']);
  expect(w.read('a.txt')).toBe(now);
  const old = first?.id as string;
  expect(await codeOf(w.git.choosePart('a.txt', 'open', { piece: old }))).toBe('changed-since');
  await w.git.commit({ message: 'One line' });
  expect(w.sh('show', 'HEAD:a.txt')).toContain('line 2\nline 2b\n');
  expect(await w.marks()).toEqual({ 'a.txt': '.M' });
});

it('says that something is different when another line is chosen, or a changed line changes again', async () => {
  const w = await world({ 'a.txt': '1\n2\n3\n' });
  w.write('a.txt', '1\n2\nx\ny\nz\n3\n');
  const choose = async (line: string) => {
    const { pieces } = await w.git.change('a.txt', 'open');
    const [piece] = pieces;
    const at = piece?.lines.findIndex((one) => one.kind === 'added' && one.text === line) as number;
    await w.git.choosePart('a.txt', 'open', { piece: piece?.id as string, lines: [at] });
  };
  await choose('x');
  const before = w.states.length;
  await choose('y');
  expect(w.states.length).toBe(before + 1);
  const { version } = await w.ready();
  w.write('a.txt', '1\n2\nx\ny\nother\n3\n');
  expect((await w.ready()).version).toBe(version + 1);
  expect((await w.ready()).version).toBe(version + 1);
});

it('keeps line endings, a missing last line break and other encodings exactly', async () => {
  const w = await world({
    'crlf.txt': 'a\r\nb\r\nc\r\n',
    'bare.txt': 'a\nb',
    'latin.txt': Buffer.from('caf\xe9\nx\n', 'latin1'),
  });
  w.write('crlf.txt', 'a\r\nB\r\nc\r\nd\r\n');
  w.write('bare.txt', 'a\nb\nc');
  w.write('latin.txt', Buffer.from('caf\xe9s\nx\ny\n', 'latin1'));
  const index = (file: string) => gitIn(w.top, ['show', `:${file}`]);
  for (const file of ['crlf.txt', 'bare.txt', 'latin.txt']) {
    const { pieces } = await w.git.change(file, 'open');
    const piece = pieces[0] as (typeof pieces)[0];
    const last = piece.lines.findLastIndex((line) => line.kind === 'added');
    await w.git.choosePart(file, 'open', { piece: piece.id, lines: [last] });
  }
  expect(index('crlf.txt')).toBe('a\r\nb\r\nc\r\nd\r\n');
  expect(index('bare.txt')).toBe('a\nb\nc');
  w.sh('checkout-index', '-f', '--prefix=out/', 'latin.txt');
  expect(readFileSync(path.join(w.root, 'out/latin.txt'))).toEqual(Buffer.from('caf\xe9\nx\ny\n', 'latin1'));
  // Files that git turns into its own endings on the way in.
  const auto = await world({ '.gitattributes': '*.txt text eol=crlf\n', 'a.txt': 'one\r\ntwo\r\n' });
  auto.write('a.txt', 'one\r\nTWO\r\nthree\r\n');
  const { pieces } = await auto.git.change('a.txt', 'open');
  await auto.git.dropPart('a.txt', { piece: pieces[0]?.id as string, lines: [1, 2] });
  expect(auto.read('a.txt')).toBe('one\r\ntwo\r\nthree\r\n');
});

it('takes names with spaces, accents, quotes and signs that mean something to git', async () => {
  const names = ['with space.txt', 'Übung/ñ é.txt', '[a]*.txt', '-dash.txt', ':(top)x.txt'];
  if (process.platform !== 'win32') names.push('quo"te\'s\t.txt');
  const allowed = names.filter((name) => process.platform !== 'win32' || !/[*:]/.test(name));
  const w = await world({ 'other.txt': 'x\n' });
  for (const name of allowed) w.write(name, 'one\ntwo\n');
  expect(Object.keys(await w.marks()).sort()).toEqual([...allowed].sort());
  await w.git.choose([allowed[0] as string, allowed[2] as string]);
  expect(Object.values(await w.marks()).filter((mark) => mark === 'A.')).toHaveLength(2);
  await w.git.choose(allowed);
  await w.git.commit({ message: 'Names' });
  for (const name of allowed) w.write(name, 'one\nTWO\n');
  for (const name of allowed) {
    const { pieces } = await w.git.change(name, 'open');
    await w.git.choosePart(name, 'open', { piece: pieces[0]?.id as string, lines: [1] });
    expect((await w.git.blame(name))[0]).toMatchObject({ line: 1, title: 'Names', author: 'Ada' });
  }
  const { momentId } = await w.git.drop(allowed);
  expect(momentId).toBeTruthy();
  expect(new Set(Object.values(await w.marks()))).toEqual(new Set(['M.']));
});

it('shows moved, binary, new and inner files as what they are', async () => {
  const w = await world({
    'old name.txt': lines(1, 20),
    'pic.bin': new Uint8Array([1, 0, 2]),
    'gone.txt': 'x\n',
  });
  w.sh('mv', 'old name.txt', 'new name.txt');
  w.write('new name.txt', `${lines(1, 20)}more\n`);
  w.write('pic.bin', new Uint8Array([1, 0, 3]));
  w.write('fresh.txt', 'a\nb');
  w.sh('rm', '-q', 'gone.txt');
  gitIn(w.top, ['init', '-q', 'inner']);
  gitIn(path.join(w.top, 'inner'), ['commit', '-q', '--allow-empty', '-m', 'x']);
  const { files } = await w.ready();
  const by = Object.fromEntries(files.map((file) => [file.path, file]));
  expect(by['new name.txt']).toMatchObject({
    from: 'old name.txt',
    chosen: 'moved',
    open: 'changed',
    plus: 1,
  });
  expect(by['pic.bin']).toMatchObject({ open: 'changed', binary: true });
  expect(by['fresh.txt']).toMatchObject({ open: 'new', plus: 2 });
  expect(by['gone.txt']).toMatchObject({ chosen: 'removed', minus: 1 });
  expect(by.inner).toMatchObject({ open: 'new', repository: true });
  expect(await w.git.change('pic.bin', 'open')).toEqual({ path: 'pic.bin', pieces: [], binary: true });
  expect(await w.git.change('fresh.txt', 'open')).toMatchObject({ before: null, after: 'a\nb' });
  expect(await codeOf(w.git.choose(['inner']))).toBe('inner-repository');
  await w.git.unchoose(['new name.txt', 'gone.txt']);
  expect(await w.marks()).toMatchObject({ 'old name.txt': '.D', 'new name.txt': '.?', 'gone.txt': '.D' });
  await w.git.commit({ message: 'All', all: true });
  expect(await w.marks()).toEqual({ inner: '.?' });
  const detail = await w.git.show('HEAD');
  expect(detail.files).toContainEqual(
    expect.objectContaining({ path: 'new name.txt', from: 'old name.txt', mark: 'moved' }),
  );
  const change = await w.git.changeIn(detail.id, 'new name.txt');
  expect(drawn(change).flat().at(-1)).toBe('+more');
  expect(change.before).toBe(lines(1, 20));
});

it('throws changes away, and the timeline brings every one of them back', async () => {
  const w = await world({ 'a.txt': lines(1, 20), 'b.txt': 'b\n', 'c.txt': 'c\n' });
  w.write('a.txt', lines(1, 20).replace('line 3\n', 'mine 3\n').replace('line 18\n', 'mine 18\n'));
  w.write('b.txt', 'chosen\n');
  await w.git.choose(['b.txt']);
  w.write('b.txt', 'chosen\nopen\n');
  w.write('new.txt', 'new\n');
  const before = [w.read('a.txt'), w.read('b.txt')];
  const { pieces } = await w.git.change('a.txt', 'open');
  const part = await w.git.dropPart('a.txt', { piece: pieces[0]?.id as string });
  expect(w.read('a.txt')).toBe(lines(1, 20).replace('line 18\n', 'mine 18\n'));
  const whole = await w.git.drop(['a.txt', 'b.txt', 'new.txt']);
  expect(w.read('a.txt')).toBe(lines(1, 20));
  // What was chosen stays chosen.
  expect(w.read('b.txt')).toBe('chosen\n');
  expect(existsSync(path.join(w.root, 'new.txt'))).toBe(false);
  expect(await w.titles()).toContain('Threw away the open changes in 3 files');
  const moments = (await w.project.history.list({})).moments;
  expect(moments.find((m) => m.title.startsWith('Threw away the'))).toMatchObject({
    actor: { kind: 'you' },
    through: 'git',
  });
  const { history } = w.project;
  const back = async (momentId: string | null, paths: string[]) => {
    const scope = { kind: 'files' as const, paths };
    const plan = await history.planGoBack({ momentId: momentId as string, side: 'after', scope });
    await history.goBack(plan.id);
  };
  await back(whole.momentId, ['b.txt', 'new.txt']);
  await back(part.momentId, ['a.txt']);
  expect([w.read('a.txt'), w.read('b.txt'), w.read('new.txt')]).toEqual([...before, 'new\n']);
});

it('puts a file in the Recycle Bin when the timeline has no copy of it', async () => {
  const w = await world({ 'a.txt': 'a\n' });
  w.write('huge.txt', 'x'.repeat(6 * 1024 * 1024));
  await w.git.drop(['huge.txt']);
  expect(w.trash).toEqual(['huge.txt']);
});

it('works in a project that is one folder of a bigger repository', async () => {
  const top = newFolder();
  gitIn(top, ['init', '-q', '-b', 'main']);
  const w = await world({ 'a.txt': 'a\n' }, { folder: top, sub: 'packages/my app', commit: false });
  writeFileSync(path.join(top, 'outside.txt'), 'x\n');
  expect(await w.marks()).toEqual({ 'a.txt': '.?' });
  gitIn(top, ['add', 'outside.txt']);
  await w.git.choose(['a.txt']);
  expect(await w.ready()).toMatchObject({ elsewhere: 1, files: [{ path: 'a.txt', chosen: 'added' }] });
  const commit = await w.git.commit({ message: 'Both' });
  expect((await w.git.show(commit.id)).files.map((file) => file.path)).toEqual(['a.txt']);
  w.write('a.txt', 'b\n');
  writeFileSync(path.join(top, 'outside.txt'), 'y\n');
  await w.git.drop(['a.txt']);
  expect(await codeOf(w.git.shelve('x'))).toBe('nothing-open');
  w.write('a.txt', 'c\n');
  w.write('new.txt', 'n\n');
  await w.git.shelve('Only mine');
  expect(await w.marks()).toEqual({});
  expect(readFileSync(path.join(top, 'outside.txt'), 'utf8')).toBe('y\n');
  expect((await w.git.log({ path: 'a.txt' })).commits).toHaveLength(1);
});

it('commits again, and says plainly why a commit is not possible', async () => {
  const w = await world({ 'a.txt': 'a\n' });
  w.write('a.txt', 'b\n');
  expect(await codeOf(w.git.commit({ message: ' ' }))).toBe('no-message');
  await w.git.choose(['a.txt']);
  await w.git.commit({ message: 'First, better', again: true });
  expect(w.sh('log', '--format=%s').trim()).toBe('First, better');
  writeFileSync(path.join(w.top, '.git/index.lock'), '');
  w.write('a.txt', 'c\n');
  await expect(w.git.choose(['a.txt'])).rejects.toMatchObject({
    code: 'locked',
    hint: expect.stringContaining('index.lock'),
  });
});

it('shows a repository inside this one that belongs to it, and leaves its files alone', async () => {
  const inner = newFolder('inner');
  gitIn(inner, ['init', '-q', '-b', 'main']);
  gitIn(inner, ['commit', '-q', '--allow-empty', '-m', 'One']);
  const w = await world({ 'a.txt': 'a\n' });
  w.sh('-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', inner, 'lib');
  w.sh('commit', '-qm', 'With lib');
  w.write('lib/dirty.txt', 'x\n');
  expect(await w.marks()).toEqual({});
  gitIn(path.join(w.top, 'lib'), ['commit', '-q', '--allow-empty', '-m', 'Two']);
  expect((await w.ready()).files).toMatchObject([{ path: 'lib', open: 'changed', repository: true }]);
  expect(await w.git.drop(['lib'])).toEqual({ momentId: null });
  expect(await codeOf(w.git.dropPart('lib', { piece: 'x' }))).toBe('whole-only');
  expect(drawn(await w.git.change('lib', 'open')).flat()).toHaveLength(2);
  await w.git.choose(['lib']);
  await w.git.commit({ message: 'Newer lib' });
  expect(await w.marks()).toEqual({});
  expect(existsSync(path.join(w.root, 'lib/dirty.txt'))).toBe(true);
});
