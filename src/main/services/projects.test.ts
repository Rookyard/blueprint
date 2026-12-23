import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Emitter } from '../../core/emitter';
import { OpenProject } from '../../core/project';
import { AppError, defaultSettings, type Project, type RecentProject, type Settings } from '../../shared';
import { DiskFolder } from '../platform/disk';
import type { ProjectSystem } from './project-system';
import { ProjectsService } from './projects';

vi.mock('electron', () => ({ app: {}, dialog: {}, shell: {}, BrowserWindow: {} }));

let base: string;
let emitter: Emitter;
let settings: Settings;
let events: string[];
let shown: string[];
let recent: RecentProject[];
let service: ProjectsService;

const at = (...parts: string[]) => path.join(base, ...parts);
async function folder(name: string, files: Record<string, string> = { 'a.txt': 'a\n' }) {
  await mkdir(at(name), { recursive: true });
  for (const [file, text] of Object.entries(files)) await writeFile(at(name, file), text);
  return at(name);
}
const system = (): ProjectSystem => ({
  platform: process.platform,
  places: () => ({
    home: at('home'),
    named: [{ name: 'Documents', path: at('home', 'Documents') }],
    system: [],
  }),
  documents: () => at('home', 'Documents'),
  sample: () => path.resolve('resources/sample/kettle'),
  pick: async () => null,
  showInExplorer: (where) => void shown.push(where),
  trash: async () => {},
});
/** What a fresh start of the app would know. */
async function restart(patch: Partial<ProjectSystem> = {}) {
  await service?.close();
  emitter = new Emitter();
  emitter.on('projects:opened', (p) => void events.push(`opened ${p.name}`));
  emitter.on('projects:closed', () => void events.push('closed'));
  emitter.on('projects:recent-changed', (list) => {
    recent = list;
  });
  service = new ProjectsService(
    new DiskFolder(at('data')),
    at('data'),
    emitter,
    () => settings,
    { ...system(), ...patch },
    { countAfter: 5, watchFor: 500, reopenFor: 3000 },
  );
  await service.load();
  return service;
}

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), 'projects-'));
  await mkdir(at('data'));
  await mkdir(at('home', 'Documents'), { recursive: true });
  settings = { ...defaultSettings(), setupDone: true };
  events = [];
  shown = [];
  recent = [];
  await restart();
});
afterEach(async () => {
  await service.close();
  await rm(base, { recursive: true, force: true });
});

test('opening the same folder again gives the same project', async () => {
  const root = await folder('kettle');
  const first = await service.open(root);
  expect(await service.open(`${root}${path.sep}`)).toBe(first);
  await service.close();
  const again = await service.open(path.join(root, '..', 'kettle'));
  expect(again.id).toBe(first.id);
  expect(await service.recent()).toHaveLength(1);
  expect(events).toEqual(['opened kettle', 'closed', 'opened kettle']);
});

test('on Windows, letter case makes no second project', async () => {
  // The Windows rules over a folder on a drive that isn't there, so only the list is checked.
  const entry = {
    id: 'abc',
    name: 'Kettle',
    root: 'Q:\\Code\\Kettle',
    lastOpenedAt: '2026-01-01T00:00:00.000Z',
  };
  await writeFile(at('data', 'projects.json'), JSON.stringify([entry]));
  await restart({ platform: 'win32' });
  await expect(service.relink('abc', 'q:/code/KETTLE/')).rejects.toMatchObject({ code: 'offline' });
  const [only] = await service.recent();
  expect(only).toMatchObject({ exists: false, pinned: false, fileCount: 0 });
});

test('closes a project whose timeline turns out to be unreadable, and says why', async () => {
  const root = await folder('kettle', { a: '1' });
  let fail = (_error: Error) => {};
  const caughtUp = new Promise<void>((_resolve, reject) => {
    fail = reject;
  });
  const begin = vi.spyOn(OpenProject.prototype, 'begin').mockResolvedValueOnce({ caughtUp });
  const trouble = vi.fn();
  emitter.on('projects:trouble', trouble);
  await service.open(root);
  begin.mockRestore();
  expect(service.active()).not.toBeNull();
  fail(new AppError('no-folder', 'The folder is gone.', 'Plug it in.'));
  await vi.waitFor(() =>
    expect(trouble).toHaveBeenCalledWith({
      code: 'no-folder',
      message: 'The folder is gone.',
      hint: 'Plug it in.',
    }),
  );
  expect(service.active()).toBeNull();
  expect(events).toEqual(['opened kettle', 'closed']);
});

test('counts files after opening, not before', async () => {
  const root = await folder('kettle', { a: '1', b: '2', c: '3' });
  expect((await service.open(root)).fileCount).toBe(0);
  await vi.waitFor(() => expect(recent[0]?.fileCount).toBe(3));
  expect((await service.current())?.fileCount).toBe(3);
  await restart();
  expect((await service.open(root)).fileCount).toBe(3);
});

test('asks before opening the home folder or a whole drive, and takes yes for an answer', async () => {
  await expect(service.open(at('home'))).rejects.toMatchObject({ code: 'too-broad' });
  await expect(service.open(path.parse(base).root)).rejects.toMatchObject({ code: 'too-broad' });
  expect(await service.recent()).toEqual([]);
  await service.open(at('home'), { force: true });
  await service.close();
  // They already said yes to this one.
  expect((await service.open(at('home'))).name).toBe('home');
});

test('a failed opening leaves the open project alone', async () => {
  const kettle = await service.open(await folder('kettle'));
  await writeFile(at('file.txt'), 'x');
  await expect(service.open(at('nowhere'))).rejects.toMatchObject({ code: 'no-folder' });
  await expect(service.open(at('file.txt'))).rejects.toMatchObject({ code: 'no-folder' });
  await expect(service.open('kettle')).rejects.toMatchObject({ code: 'no-folder' });
  await expect(service.open(at('home'))).rejects.toMatchObject({ code: 'too-broad' });
  expect(await service.current()).toBe(kettle);
  expect(events).toEqual(['opened kettle']);
});

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'says so when a folder is closed to this person',
  async () => {
    const root = await folder('secret');
    await chmod(root, 0o000);
    await expect(service.open(root)).rejects.toMatchObject({ code: 'no-access' });
    await chmod(root, 0o700);
  },
);

test('clicking two projects at once ends with one open, and nothing left behind', async () => {
  const [a, b] = [await folder('a'), await folder('b')];
  await Promise.all([service.open(a), service.open(b), service.open(a), service.close()]);
  expect(await service.current()).toBeNull();
  expect(events).toEqual(['opened a', 'closed', 'opened b', 'closed', 'opened a', 'closed']);
});

test('a project that moved keeps its id, also after leaving the list', async () => {
  const { id } = await service.open(await folder('kettle'));
  await service.close();
  await rename(at('kettle'), at('teapot'));
  expect((await service.recent())[0]).toMatchObject({ exists: false, missing: 'folder' });

  const found = await service.relink(id, at('teapot'));
  expect(found).toMatchObject({ id, name: 'teapot' });
  expect(await service.recent()).toMatchObject([{ id, name: 'teapot', exists: true }]);

  await service.forget(id);
  await restart();
  expect((await service.open(at('teapot'))).id).toBe(id);
  // A new folder in the old place is another project, with its own timeline.
  expect((await service.open(await folder('kettle'))).id).not.toBe(id);
});

test('a project cannot move onto another one', async () => {
  const a = await service.open(await folder('a'));
  await service.open(await folder('b'));
  await expect(service.relink(a.id, at('b'))).rejects.toMatchObject({ code: 'already-listed' });
  expect(await service.recent()).toHaveLength(2);
});

test('pins stay on top and never fall off the end of the list', async () => {
  const saved = Array.from({ length: 60 }, (_, i) => ({
    id: `p${i}`,
    name: `p${i}`,
    root: at(`p${i}`),
    lastOpenedAt: new Date(2026, 0, 60 - i).toISOString(),
    fileCount: 1,
    isSample: false,
    pinned: i === 59,
  }));
  await writeFile(at('data', 'projects.json'), JSON.stringify(saved));
  await restart();
  await service.pin('p3', true);
  const list = await service.recent();
  expect(list.map((p) => p.id).slice(0, 3)).toEqual(['p3', 'p59', 'p0']);
  expect(list).toHaveLength(42);
});

test('a damaged entry costs that entry, and a damaged file is kept aside', async () => {
  const good = { id: 'ok', name: 'ok', root: at('ok'), lastOpenedAt: '2026-01-01T00:00:00.000Z' };
  await writeFile(at('data', 'projects.json'), JSON.stringify({ recent: [{ id: 7 }, good, null] }));
  await restart();
  expect((await service.recent()).map((p) => p.id)).toEqual(['ok']);

  vi.spyOn(console, 'error').mockImplementation(() => {});
  await writeFile(at('data', 'projects.json'), '{"recent": [');
  await restart();
  expect(await service.recent()).toEqual([]);
  expect((await readdir(at('data'))).some((name) => name.includes('damaged'))).toBe(true);
  vi.restoreAllMocks();
});

test('opens the last project by itself only when asked to', async () => {
  await service.open(await folder('a'));
  await service.open(await folder('b'));
  await restart();
  expect(await service.current()).toBeNull();
  settings.home.reopenLastProject = true;
  await restart();
  const [first, second] = await Promise.all([service.current(), service.current()]);
  expect(first).toMatchObject({ name: 'b' } satisfies Partial<Project>);
  expect(second).toBe(first);
  // Going home afterwards stays home.
  await service.close();
  expect(await service.current()).toBeNull();
});

test('after a restart for a new version the same project is open, whatever the setting says', async () => {
  await service.open(await folder('a'));
  await service.open(await folder('b'));
  await restart();
  service.comeBackTo(at('a'));
  expect(await service.current()).toMatchObject({ name: 'a' });
  await service.close();
  expect(await service.current()).toBeNull();
});

test('a last project that is gone leaves the person at home', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await service.open(await folder('a'));
  settings.home.reopenLastProject = true;
  await service.close();
  await rm(at('a'), { recursive: true });
  await restart();
  expect(await service.current()).toBeNull();
  vi.restoreAllMocks();
});

test('makes a new project and remembers where', async () => {
  const project = await service.create({ parent: at('home'), name: '  Tide pool ' });
  expect(project).toMatchObject({ name: 'Tide pool', root: at('home', 'Tide pool') });
  expect(await service.newProjectPlace()).toBe(at('home'));
  await expect(service.create({ parent: at('home'), name: 'Tide pool' })).rejects.toMatchObject({
    code: 'name-taken',
  });
  await expect(service.create({ parent: at('home'), name: 'nul' })).rejects.toMatchObject({
    code: 'bad-name',
  });
  await expect(service.create({ parent: at('gone'), name: 'x' })).rejects.toMatchObject({
    code: 'no-folder',
  });
  await rm(at('home'), { recursive: true });
  expect(await service.newProjectPlace()).toBe(at('home', 'Documents'));
});

test('a new project starts on a baseplate, with the id it was given', async () => {
  const id = 'abcdef0123456789';
  const check = await service.checkNew({ parent: at('home'), name: 'Bird book' });
  expect(check).toEqual({ problem: null, id: null });
  const start = { baseplate: 'python', files: 'all' } as const;
  const project = await service.create({ parent: at('home'), name: 'Bird book', id, start });
  expect(project.id).toBe(id);
  expect((await readdir(project.root)).sort()).toEqual(
    ['.gitignore', 'README.md', 'main.py', 'test_words.py', 'words.py'].sort(),
  );
  expect(await readFile(path.join(project.root, 'README.md'), 'utf8')).toMatch(/^# Bird book\n/);
  // Taken off the list and opened again, its timeline is still the same one.
  await service.close();
  await service.forget(id);
  expect((await service.open(project.root)).id).toBe(id);
  // The same id twice would be two projects with one timeline.
  const other = await service.create({ parent: at('home'), name: 'Other', id });
  expect(other.id).not.toBe(id);
  expect(await readdir(other.root)).toEqual([]);
  const plain = { baseplate: 'rust', files: 'ignore' } as const;
  const third = await service.create({ parent: at('home'), name: 'Third', id: '../../x', start: plain });
  expect(await readdir(third.root)).toEqual(['.gitignore']);
  expect(third.id).toMatch(/^[0-9a-f]{16}$/);
});

test('a name is looked at without making anything', async () => {
  await folder('home/Taken');
  const look = (name: string, parent = at('home')) => service.checkNew({ parent, name });
  expect((await look('Taken')).problem?.message).toBe("There's already a folder called Taken there.");
  expect((await look('nul')).problem?.message).toContain('Windows keeps the name');
  expect((await look('a?')).problem?.message).toContain('?');
  expect((await look('fine')).problem).toBeNull();
  expect(await readdir(at('home'))).not.toContain('fine');
});

test('a new project where one was deleted keeps the timeline that can bring it back', async () => {
  const first = await service.create({ parent: at('home'), name: 'Bird book', id: 'aaaaaaaaaaaaaaaa' });
  await service.close();
  await rm(first.root, { recursive: true });
  for (const forget of [false, true]) {
    if (forget) await service.forget(first.id);
    expect((await service.checkNew({ parent: at('home'), name: 'Bird book' })).id).toBe(first.id);
  }
  const again = await service.create({ parent: at('home'), name: 'Bird book', id: 'bbbbbbbbbbbbbbbb' });
  expect(again.id).toBe(first.id);
});

test('a baseplate that can not be written leaves the name free', async () => {
  const write = vi.spyOn(DiskFolder.prototype, 'write');
  write.mockImplementationOnce(async function (this: DiskFolder, file, bytes) {
    await mkdir(path.join(this.root, path.dirname(file)), { recursive: true });
    await writeFile(path.join(this.root, file), bytes);
  } as DiskFolder['write']);
  write.mockRejectedValueOnce(new AppError('disk-full', 'That drive is full.'));
  const input = { parent: at('home'), name: 'Full', start: { baseplate: 'c', files: 'all' } } as const;
  await expect(service.create(input)).rejects.toMatchObject({ code: 'disk-full' });
  write.mockRestore();
  expect(await readdir(at('home'))).not.toContain('Full');
  expect((await service.create(input)).name).toBe('Full');
  await expect(
    service.create({ ...input, name: 'No', start: { baseplate: 'cobol', files: 'all' } }),
  ).rejects.toMatchObject({ code: 'no-baseplate' });
  expect(await readdir(at('home'))).not.toContain('No');
});

test('the practice project is copied once and never over a folder of the same name', async () => {
  await folder('home/Documents/Kettle', { 'package.json': '{"name":"my own kettle"}' });
  const sample = await service.openSample();
  expect(sample).toMatchObject({ name: 'Kettle 2', isSample: true });
  expect(await readdir(sample.root)).toContain('.gitignore');
  expect(await readFile(at('home/Documents/Kettle/package.json'), 'utf8')).toContain('my own kettle');
  await service.close();
  await service.forget(sample.id);
  expect((await service.openSample()).id).toBe(sample.id);
  expect((await readdir(at('home', 'Documents'))).sort()).toEqual(['Kettle', 'Kettle 2']);
});

test('the practice project has another place to go when Documents is closed', async () => {
  await writeFile(at('blocked'), 'a file, so nothing can be made inside');
  await restart({ documents: () => at('blocked', 'Documents') });
  expect((await service.openSample()).root).toBe(at('data', 'practice', 'Kettle'));
});

test('shows a project in Explorer, but not one that is gone', async () => {
  const { id, root } = await service.open(await folder('a'));
  await service.show(id);
  expect(shown).toEqual([root]);
  await service.close();
  await rm(root, { recursive: true });
  await expect(service.show(id)).rejects.toMatchObject({ code: 'no-folder' });
});
