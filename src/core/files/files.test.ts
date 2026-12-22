import { describe, expect, it, vi } from 'vitest';
import { AppError, type FileChange, PRODUCT } from '../../shared';
import { ChangeAttribution } from '../attribution';
import { sha256, toBytes } from '../platform';
import { MemoryFolder } from '../platform/memory';
import { openMemoryProject } from '../testing/project';
import { copyName, problemWithName, splitName } from './names';
import { FilesService } from './service';
import { decode, encode, eolOf, rewrite, withEndings, withPlainEndings } from './text';

/** Files on their own, with everything they tell the project. */
function open(start: Record<string, string> = {}, hide = ['.git', 'node_modules']) {
  const folder = new MemoryFolder('test', start);
  const told: FileChange[][] = [];
  const trash = vi.fn(async (paths: string[]) => {
    for (const path of paths) await folder.remove(path);
  });
  const files = new FilesService(folder, {
    hide: () => hide,
    trash,
    attribution: new ChangeAttribution(),
    changed: async (changes) => void told.push(changes),
  });
  const text = async (path: string) => {
    const bytes = await folder.read(path);
    return bytes && new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
  };
  const short = () =>
    told.map((batch) =>
      batch.map(
        (c) => `${c.type} ${c.path}${c.from ? ` from ${c.from}` : ''}${c.ignored ? ' (ignored)' : ''}`,
      ),
    );
  return { files, folder, told, short, trash, text };
}
const code = (promise: Promise<unknown>) =>
  promise.then(
    () => 'fine',
    (error) => (error instanceof AppError ? error.code : String(error)),
  );

describe('names', () => {
  it('refuses what Windows refuses', () => {
    for (const bad of [
      ...['', ' ', '.', '..', 'a:b', 'a?', '"x"', 'a|b', '<a>', 'a*', 'a/b', 'a\\b', 'tab\there'],
      ...['con', 'CON', 'con.txt', 'aux.tar.gz', 'NUL .txt', 'com1', 'LPT9.md', 'com¹', 'conin$'],
      ...['ends.', 'ends ', '...', 'x'.repeat(256)],
    ]) {
      expect(problemWithName(bad), bad).toMatch(/\.$/);
    }
  });
  it('takes ordinary and unusual names', () => {
    for (const good of [
      ...['a.ts', '.env', '.gitignore', 'con-tact.ts', 'console.ts', 'com10', 'com', 'null.ts', 'a..b'],
      ...[
        '[id].tsx',
        '(group)',
        '+page.svelte',
        'été.md',
        '茶.ts',
        '🫖.txt',
        "it's.txt",
        'a b.txt',
        '#1.txt',
      ],
    ]) {
      expect(problemWithName(good), good).toBeNull();
    }
  });
  it('names copies so that they stay what they were', () => {
    expect(copyName('tea.ts', 1)).toBe('tea copy.ts');
    expect(copyName('tea copy.ts', 2)).toBe('tea copy 2.ts');
    expect(copyName('tea copy 2.ts', 3)).toBe('tea copy 3.ts');
    expect(copyName('tea.test.ts', 1)).toBe('tea copy.test.ts');
    expect(copyName('.env', 1)).toBe('.env copy');
    expect(copyName('v1.2', 1, true)).toBe('v1.2 copy');
    expect(splitName('types.d.ts')).toEqual({ stem: 'types', ending: '.d.ts' });
  });
});

describe('text', () => {
  const round = (bytes: Uint8Array) => {
    const decoded = decode(bytes);
    return decoded && encode(decoded.raw, decoded);
  };
  const utf16 = (text: string, little: boolean, mark: boolean) =>
    encode(text, { encoding: little ? 'utf-16le' : 'utf-16be', mark });

  it('gives back the very same bytes', () => {
    const samples = [
      toBytes('plain\r\nmixed\nlines\r'),
      toBytes('\ufeffwith a mark'),
      utf16('Grüße 🫖\r\n', true, true),
      utf16('Grüße 🫖\r\n', false, true),
      utf16('no mark, mostly plain letters', true, false),
      Uint8Array.from({ length: 224 }, (_, i) => i + 32),
      new Uint8Array(),
    ];
    for (const bytes of samples) expect(round(bytes)).toEqual(bytes);
  });
  it('knows text from the rest', () => {
    expect(decode(toBytes('caf\u00e9'))?.encoding).toBe('utf-8');
    expect(decode(Uint8Array.from([99, 97, 102, 0xe9, 32, 0x93, 0x94]))?.raw).toBe('café “”');
    expect(decode(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13]))).toBeNull();
    expect(decode(toBytes('%PDF-1.7 looks like text for a while'))).toBeNull();
    expect(decode(Uint8Array.from([1, 2, 3, 0xff, 4, 5, 6, 7]))).toBeNull();
    expect(decode(Uint8Array.from([0xff, 0xfe, 65]))).toBeNull();
  });
  it('moves an old file to UTF-8 rather than losing a letter', () => {
    const bytes = encode('café → tea', { encoding: 'windows-1252', mark: false });
    expect(new TextDecoder().decode(bytes)).toBe('café → tea');
  });
  it('puts line endings back', () => {
    expect(eolOf('a\r\nb\r\nc\n')).toBe('crlf');
    expect(eolOf('a\nb\r\n')).toBe('lf');
    expect(withPlainEndings('a\r\nb\rc\n')).toBe('a\nb\nc\n');
    expect(withEndings('a\nb', undefined, 'a\r\nc')).toBe('a\r\nb');
    expect(withEndings('a\r\nb', 'lf', null)).toBe('a\nb');
    expect(withEndings('a\nb\n', 'crlf', 'a\nb\n')).toBe('a\r\nb\r\n');
  });
  it('touches only the lines that changed in a file with mixed endings', () => {
    const before = 'one\r\ntwo\nthree\r\nfour\nfive\r\n';
    expect(withEndings('one\ntwo\nTHREE\nextra\nfour\nfive\n', undefined, before)).toBe(
      'one\r\ntwo\nTHREE\r\nextra\r\nfour\nfive\r\n',
    );
    expect(withEndings(withPlainEndings(before), undefined, before)).toBe(before);
    expect(withEndings('five\n', undefined, before)).toBe('five\r\n');
    expect(withEndings('', undefined, before)).toBe('');
  });
});

describe('reading and saving', () => {
  it('keeps line endings, the mark and the last line as they were', async () => {
    const { files, text } = open({ 'a.txt': '\ufeffone\r\ntwo', 'b.txt': 'one\ntwo\n' });
    const a = await files.read('a.txt');
    expect(a).toMatchObject({ text: 'one\ntwo', eol: 'crlf' });
    await files.save({ path: 'a.txt', text: 'one\nmore\ntwo', baseHash: a.hash, eol: a.eol });
    expect(await text('a.txt')).toBe('\ufeffone\r\nmore\r\ntwo');
    const b = await files.read('b.txt');
    const saved = await files.save({ path: 'b.txt', text: 'two\n', baseHash: b.hash });
    expect(await text('b.txt')).toBe('two\n');
    expect(saved).toEqual({ ok: true, hash: (await files.read('b.txt')).hash });
  });
  it('writes nothing when someone else changed the file', async () => {
    const { files, folder, text, told } = open({ 'a.txt': 'one' });
    const { hash } = await files.read('a.txt');
    await folder.write('a.txt', toBytes('theirs'));
    const result = await files.save({ path: 'a.txt', text: 'mine', baseHash: hash });
    expect(result).toEqual({
      ok: false,
      reason: 'changed-on-disk',
      diskHash: (await files.read('a.txt')).hash,
    });
    expect(await text('a.txt')).toBe('theirs');
    expect(await files.save({ path: 'gone.txt', text: 'x', baseHash: hash })).toMatchObject({
      ok: false,
      diskHash: null,
    });
    expect(told).toEqual([]);
  });
  it('writes nothing when someone changes the file during the save itself', async () => {
    const { files, folder, told, text } = open({ 'a.txt': 'one' });
    const { hash } = await files.read('a.txt');
    const write = folder.write.bind(folder);
    folder.write = async (path, bytes, over) => {
      await write('a.txt', toBytes('an agent was here'));
      return write(path, bytes, over);
    };
    const theirs = await sha256(toBytes('an agent was here'));
    expect(await files.save({ path: 'a.txt', text: 'mine', baseHash: hash })).toEqual({
      ok: false,
      reason: 'changed-on-disk',
      diskHash: theirs,
    });
    expect(await text('a.txt')).toBe('an agent was here');
    expect(told).toEqual([]);
  });
  it('puts a version nobody noticed on the timeline before saving over it', async () => {
    const { project, folder } = await openMemoryProject({ 'a.txt': 'one' });
    await folder.write('a.txt', toBytes('from another program'));
    const { hash } = await project.files.read('a.txt');
    await project.files.save({ path: 'a.txt', text: 'mine', baseHash: hash });
    const { moments } = await project.history.list({});
    expect(moments.map((m) => m.actor.kind)).toEqual(['you', 'outside', 'app']);
    const [mine] = moments;
    expect((await project.history.fileAt(mine?.id ?? '', 'a.txt', 'before')).text).toBe(
      'from another program',
    );
  });
  it('keeps our own folder in the project off the timeline, also when somebody edits in it', async () => {
    const path = `${PRODUCT.projectFolder}/notes.json`;
    const { project } = await openMemoryProject({ 'a.txt': 'one', [path]: '{}' });
    const { hash } = await project.files.read(path);
    await project.files.save({ path, text: '{ }', baseHash: hash });
    expect((await project.history.list({})).moments.map((m) => m.kind)).toEqual(['start']);
  });
  it('lets only one of many saves from the same start win', async () => {
    const { files, told } = open({ 'a.txt': 'start' });
    const { hash } = await files.read('a.txt');
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => files.save({ path: 'a.txt', text: `${i}`, baseHash: hash })),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await files.read('a.txt')).text).toBe('0');
    expect(told).toHaveLength(1);
  });
  it('lets only one of two people make the same new file', async () => {
    const { files } = open();
    const both = await Promise.all([
      code(files.createFile('a.ts', '1')),
      code(files.createFile('a.ts', '2')),
    ]);
    expect(both).toEqual(['fine', 'name-taken']);
    expect((await files.read('a.ts')).text).toBe('1');
  });
  it('says nothing when nothing changed', async () => {
    const { files, told } = open({ 'a.txt': 'same\r\n' });
    const { hash } = await files.read('a.txt');
    expect(await files.save({ path: 'a.txt', text: 'same\n', baseHash: hash })).toEqual({ ok: true, hash });
    expect(told).toEqual([]);
  });
  it('is politely honest about files it cannot show', async () => {
    const { files, folder } = open({ 'a.txt': 'x' });
    await folder.write('picture.png', Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 1]));
    await folder.write('huge.log', new Uint8Array(6 * 1024 * 1024).fill(65));
    const picture = await files.read('picture.png');
    expect(picture).toMatchObject({
      text: null,
      reason: 'binary',
      picture: 'data:image/png;base64,iVBORwAB',
    });
    expect(await files.read('huge.log')).toMatchObject({ text: null, reason: 'too-big', hash: '' });
    expect(await code(files.save({ path: 'picture.png', text: 'x', baseHash: picture.hash }))).toBe(
      'not-text',
    );
    expect(await files.save({ path: 'huge.log', text: 'x', baseHash: '' })).toMatchObject({ ok: false });
    expect(await code(files.read('nope.txt'))).toBe('no-file');
    expect(await code(files.read('../../etc/passwd'))).toBe('outside-project');
    expect(await code(files.read('C:\\Windows\\win.ini'))).toBe('outside-project');
  });
  it('counts a save as done even when the timeline has trouble', async () => {
    const folder = new MemoryFolder('test', { 'a.txt': 'x' });
    const complain = vi.spyOn(console, 'error').mockImplementation(() => {});
    const files = new FilesService(folder, {
      hide: () => [],
      trash: async () => {},
      attribution: new ChangeAttribution(),
      changed: async () => {
        throw new Error('timeline');
      },
    });
    const { hash } = await files.read('a.txt');
    expect(await files.save({ path: 'a.txt', text: 'y', baseHash: hash })).toMatchObject({ ok: true });
    expect(complain).toHaveBeenCalledOnce();
    complain.mockRestore();
  });
});

describe('making, moving and removing', () => {
  it('makes folders on the way and tells about them', async () => {
    const { files, short } = open();
    await files.createFile('a/b/c.ts', 'x');
    await files.createFolder('a/empty');
    expect(short()).toEqual([['added a', 'added a/b', 'added a/b/c.ts'], ['added a/empty']]);
    expect((await files.list('a')).map((e) => [e.name, e.kind])).toEqual([
      ['b', 'folder'],
      ['empty', 'folder'],
    ]);
  });
  it('refuses names and places that cannot work', async () => {
    const { files, folder, told } = open({ 'a.ts': 'x', 'src/b.ts': 'x' });
    expect(await code(files.createFile('nul.txt'))).toBe('bad-name');
    expect(await code(files.createFile('new/ends./b.ts'))).toBe('bad-name');
    expect(await code(files.createFile('src'))).toBe('name-taken');
    expect(await code(files.createFolder('src'))).toBe('name-taken');
    expect(await code(files.createFile('a.ts/b.ts'))).toBe('not-a-folder');
    expect(await code(files.createFile(''))).toBe('bad-name');
    expect(await code(files.move('src', 'src/deeper'))).toBe('inside-itself');
    expect(await code(files.move('a.ts', 'src/b.ts'))).toBe('name-taken');
    expect(await code(files.move('a.ts', 'what?.ts'))).toBe('bad-name');
    expect(await code(files.move('gone.ts', 'b.ts'))).toBe('no-file');
    expect(await code(files.move('', 'b'))).toBe('no');
    expect(await code(files.trash(['src', '']))).toBe('no');
    expect(folder.paths()).toEqual(['a.ts', 'src/b.ts']);
    expect(told).toEqual([]);
  });
  it('tells where every file of a renamed folder came from, in one go', async () => {
    const { files, short } = open({
      'lib/a.ts': '1',
      'lib/deep/b.ts': '2',
      'lib/node_modules/x/index.js': '3',
      'other.ts': '4',
    });
    await files.move('lib', 'helpers');
    expect(short()).toEqual([
      [
        'removed lib',
        'removed lib/deep',
        'removed lib/deep/b.ts',
        'removed lib/a.ts',
        'added helpers from lib',
        'added helpers/deep from lib/deep',
        'added helpers/deep/b.ts from lib/deep/b.ts',
        'added helpers/a.ts from lib/a.ts',
      ],
    ]);
    expect(await files.all()).toEqual(['helpers/deep/b.ts', 'helpers/a.ts', 'other.ts']);
  });
  it('renames when only the case of letters changes', async () => {
    const { files, folder, short } = open({ 'cart.ts': 'x', 'Two.ts': '1', 'two.ts': '2' });
    expect((await files.move('cart.ts', 'Cart.ts')).name).toBe('Cart.ts');
    expect(short()).toEqual([['removed cart.ts', 'added Cart.ts from cart.ts']]);
    expect(await code(files.move('two.ts', 'Two.ts'))).toBe('name-taken');
    expect(folder.paths()).toEqual(['Cart.ts', 'Two.ts', 'two.ts']);
  });
  it('renames by case on a disk that finds a file under any case', async () => {
    const { files, folder } = open({ 'src/cart.ts': 'x' });
    const stat = folder.stat.bind(folder);
    folder.stat = (path) =>
      stat(path.replace(/cart/i, folder.paths()[0]?.includes('Cart') ? 'Cart' : 'cart'));
    expect((await files.move('src/cart.ts', 'src/Cart.ts')).name).toBe('Cart.ts');
    expect(folder.paths()).toEqual(['src/Cart.ts']);
  });
  it('copies files and whole folders under a free name', async () => {
    const { files, folder, short } = open({
      'a.test.ts': '1',
      'lib/b.ts': '2',
      'lib/.env': '3',
      'lib/node_modules/x.js': '4',
    });
    expect((await files.duplicate('a.test.ts')).name).toBe('a copy.test.ts');
    expect((await files.duplicate('a.test.ts')).name).toBe('a copy 2.test.ts');
    expect((await files.duplicate('lib')).path).toBe('lib copy');
    expect((await files.copy('a.test.ts', 'lib')).path).toBe('lib/a.test.ts');
    expect((await files.copy('a.test.ts', 'lib')).path).toBe('lib/a copy.test.ts');
    expect(folder.paths().filter((path) => path.startsWith('lib copy'))).toEqual([
      'lib copy/.env',
      'lib copy/b.ts',
    ]);
    expect(short()[2]).toEqual(['added lib copy', 'added lib copy/b.ts', 'added lib copy/.env']);
    expect(await code(files.copy('lib', 'lib'))).toBe('inside-itself');
  });
  it('moves a folder to the bin once, with everything in it', async () => {
    const { files, trash, short } = open({ 'lib/a.ts': '1', 'lib/b.ts': '2', 'c.ts': '3' });
    await files.trash(['lib/a.ts', 'lib', 'c.ts', 'lib']);
    expect(trash).toHaveBeenCalledWith(['lib', 'c.ts']);
    expect(short()).toEqual([['removed lib', 'removed lib/a.ts', 'removed lib/b.ts', 'removed c.ts']]);
  });
  it('tells the truth when only some could go to the bin', async () => {
    const { files, folder, trash, short } = open({ 'a.ts': '1', 'b.ts': '2' });
    trash.mockImplementation(async () => {
      await folder.remove('a.ts');
      throw new Error('0x80270020');
    });
    await expect(files.trash(['a.ts', 'b.ts'])).rejects.toMatchObject({
      code: 'not-trashed',
      message: "Windows couldn't move b.ts to the Recycle Bin.",
    });
    expect(short()).toEqual([['removed a.ts']]);
  });
  it('gives the timeline one moment for a renamed folder', async () => {
    const { project } = await openMemoryProject({ 'lib/a.ts': 'export const a = 1', 'lib/b.ts': 'b' });
    await project.files.move('lib', 'src');
    const { moments } = await project.history.list({});
    expect(moments[0]?.files.map((f) => `${f.from} to ${f.path}`).sort()).toEqual([
      'lib/a.ts to src/a.ts',
      'lib/b.ts to src/b.ts',
    ]);
    expect(moments).toHaveLength(2);
  });
});

describe('what is left out', () => {
  it('marks what .gitignore and the hide list leave out', async () => {
    const { files } = open({
      '.gitignore': 'dist/\n*.log\n!keep.log\n',
      'dist/out.js': '',
      'a.log': '',
      'keep.log': '',
      'node_modules/x/index.js': '',
      'src/deep.log': '',
      'src/a.ts': '',
      'src/.gitignore': 'a.ts\n',
    });
    const names = async (folder: string) =>
      (await files.list(folder)).map((e) => (e.ignored ? `(${e.name})` : e.name));
    expect(await names('')).toEqual(['(dist)', '(node_modules)', 'src', '.gitignore', '(a.log)', 'keep.log']);
    expect(await names('src')).toEqual(['.gitignore', '(a.ts)', '(deep.log)']);
    expect(await names('dist')).toEqual(['(out.js)']);
    expect(await files.all()).toEqual(['src/.gitignore', '.gitignore', 'keep.log']);
  });
  it('keeps ignored files off the timeline but tells the organizer', async () => {
    const { project } = await openMemoryProject({ '.gitignore': '.env\n', 'a.ts': '' });
    const seen: FileChange[] = [];
    const { files } = project;
    const spy = vi.spyOn(project.history, 'record');
    // biome-ignore lint/complexity/useLiteralKeys: the emitter is private on purpose
    project['emitter'].on('files:changed', (changes) => seen.push(...changes));
    await files.createFile('.env', 'KEY=1');
    expect(seen).toMatchObject([{ path: '.env', ignored: true }]);
    expect(spy).not.toHaveBeenCalled();
  });
  it('never shows its own temporary files', async () => {
    const { files } = open({ '.~0123456789ab.tmp': 'half', 'a.deadbeef.tmp': 'theirs' });
    expect((await files.list('')).map((e) => e.name)).toEqual(['a.deadbeef.tmp']);
  });
  it('opens a project with a folder nobody may look into, and takes nothing in it for deleted', async () => {
    const { project, folder } = await openMemoryProject({ 'a.ts': '1', 'locked/b.ts': '2' });
    const [list, stat] = [folder.list.bind(folder), folder.stat.bind(folder)];
    const shut = (path: string) => {
      if (path.startsWith('locked')) throw new AppError('locked', "locked can't be changed right now.");
    };
    folder.list = async (path) => {
      shut(path);
      return list(path);
    };
    folder.stat = async (path) => {
      if (path !== 'locked') shut(path);
      return stat(path);
    };
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await project.files.all()).toEqual(['a.ts']);
    await project.history.checkpoint('Here');
    expect((await project.history.list({})).moments.map((m) => m.kind)).toEqual(['checkpoint', 'start']);
    quiet.mockRestore();
  });
  it('says so when the project folder is gone', async () => {
    const { files, folder } = open();
    expect(await files.list('')).toEqual([]);
    folder.stat = async () => null;
    expect(await code(files.list(''))).toBe('no-folder');
  });
});

describe('a file rewritten by a program that only knows text', () => {
  const old = (text: string) => Uint8Array.from([...text].map((c) => c.charCodeAt(0)));
  it('keeps the encoding, the mark and the line endings it had', () => {
    const cafe = old('café\r\nthé\r\n');
    expect(rewrite('café\nthé vert\n', cafe)).toEqual(old('café\r\nthé vert\r\n'));
    const marked = toBytes('\ufeffa\r\nb\r\n');
    expect(rewrite('a\nB\n', marked)).toEqual(toBytes('\ufeffa\r\nB\r\n'));
    expect(rewrite('\ufeffa\r\nB\r\n', marked)).toEqual(toBytes('\ufeffa\r\nB\r\n'));
  });
  it('changes only the line endings when that was the point', () => {
    expect(rewrite('a\nb\n', toBytes('a\r\nb\r\n'))).toEqual(toBytes('a\nb\n'));
    expect(rewrite('a\r\nb\r\n', toBytes('a\nb\n'))).toEqual(toBytes('a\r\nb\r\n'));
  });
  it('writes new and binary files as they come', () => {
    expect(rewrite('\ufeffa\r\n', null)).toEqual(toBytes('\ufeffa\r\n'));
    expect(rewrite('a\n', Uint8Array.of(0, 1, 2))).toEqual(toBytes('a\n'));
  });
});
