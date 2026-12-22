import { describe, expect, it, vi } from 'vitest';
import { type Actor, defaultSettings, type FileChange, PRODUCT } from '../shared';
import { toBytes } from './platform';
import { MemoryFolder } from './platform/memory';
import { openMemoryProject } from './testing/project';

const agent: Actor = { kind: 'agent', agentId: 'a', sessionId: 's', name: 'Ada' };
const notes = `${PRODUCT.projectFolder}/notes.json`;

describe('what the timeline follows', () => {
  it.each([
    ['another program', { kind: 'outside' } as Actor],
    ['an agent', agent],
  ])('leaves out ignored files and our own folder when %s writes them', async (_who, actor) => {
    const { project, folder } = await openMemoryProject({
      '.gitignore': 'dist/\n*.log\n',
      'src/a.ts': 'export const a = 1;\n',
    });
    if (actor.kind === 'agent') {
      project.attribution.setWorking('s', actor);
      await project.history.beginTurn({ sessionId: 's', actor, title: 'Build it' });
    }
    const paths = ['src/a.ts', 'dist/a.js', 'dist/deep/b.js', 'run.log', notes, '.env.log'];
    for (const path of paths) await folder.write(path, toBytes('changed\n'));
    // As a folder watcher tells it, and once more the way someone who doesn't know the rules would.
    const said = (more: Partial<FileChange>): FileChange[] => [
      { path: 'dist', type: 'added', kind: 'folder', actor, ...more },
      ...paths.map((path): FileChange => ({ path, type: 'changed', kind: 'file', actor, ...more })),
    ];
    await project.changed(said({}));
    await project.changed(said({}));
    if (actor.kind === 'agent') await project.history.endTurn('s');
    const { moments } = await project.history.list({});
    const touched = moments.filter((m) => m.kind !== 'start').flatMap((m) => m.files.map((f) => f.path));
    expect([...new Set(touched)]).toEqual(['src/a.ts']);
    expect(await project.history.treeAt(moments[0]?.id ?? '', 'after')).toEqual(['.gitignore', 'src/a.ts']);
    await project.stop();
  });
});

describe('closing a project', () => {
  it('still saves the timeline and the notes when something else fails to stop', async () => {
    const { project } = await openMemoryProject({ 'a.ts': '' });
    const stopped: string[] = [];
    project.beforeStop(async () => {
      throw new Error('the program hung');
    });
    project.beforeStop(async () => void stopped.push('agents'));
    vi.spyOn(project.notes, 'stop').mockImplementation(async () => {
      stopped.push('notes');
      throw new Error('no room on the disk');
    });
    const timeline = project.history.stop.bind(project.history);
    vi.spyOn(project.history, 'stop').mockImplementation(async () => {
      await timeline();
      stopped.push('timeline');
    });
    await expect(project.stop()).rejects.toThrow('the program hung');
    expect(stopped).toEqual(['agents', 'notes', 'timeline']);
  });
  it('still notes what two agents changed while they were being stopped', async () => {
    const { project, folder } = await openMemoryProject({ 'a.ts': '' });
    project.beforeStop(async () => {
      project.attribution.expect('a.ts', agent);
      project.attribution.expect('a.ts', { ...agent, agentId: 'b', sessionId: 't', name: 'Bo' });
      await folder.write('a.ts', toBytes('one last line\n'));
      await project.noticed([{ path: 'a.ts', type: 'changed', kind: 'file' }]);
    });
    await project.stop();
    const { moments } = await project.history.list({});
    expect(moments[0]?.files.map((f) => f.path)).toEqual(['a.ts']);
  });
});

it('takes hidden names out of the blueprint as soon as the setting changes', async () => {
  const settings = defaultSettings();
  const { project, emitter } = await openMemoryProject(
    { 'src/a.ts': 'export const a = 1;\n', 'made/b.ts': 'export const b = 1;\n' },
    { hide: () => settings.files.hide },
  );
  const files = async () => Object.keys((await project.graph.get()).files).sort();
  expect(await files()).toEqual(['made/b.ts', 'src/a.ts']);
  settings.files.hide = [...settings.files.hide, 'made'];
  emitter.emit('settings:changed', settings);
  await vi.waitFor(async () => expect(await files()).toEqual(['src/a.ts']));
  await project.stop();
});

it('never takes files for new ones when their folder was shut on the first day', async () => {
  const files = { 'a.ts': 'one\n', 'locked/old.ts': 'was here\n', 'locked/deep/older.ts': 'me too\n' };
  const folder = new MemoryFolder('test', files);
  const data = new MemoryFolder('data');
  const list = folder.list.bind(folder);
  vi.spyOn(console, 'warn').mockImplementationOnce(() => {});
  folder.list = async (path) => {
    if (path.startsWith('locked')) throw new Error('EPERM');
    return list(path);
  };
  const first = await openMemoryProject({}, { folder, data });
  await first.project.stop();
  folder.list = list;
  // The next day it opens, someone works in it, and then goes back to the start.
  const { project } = await openMemoryProject({}, { folder, data });
  await folder.write('locked/old.ts', toBytes('changed\n'));
  await folder.write('b.ts', toBytes('new\n'));
  await project.noticed([
    { path: 'locked/old.ts', type: 'changed', kind: 'file' },
    { path: 'b.ts', type: 'added', kind: 'file' },
  ]);
  const { moments } = await project.history.list({});
  const scope = { kind: 'project' } as const;
  const plan = await project.history.planGoBack({ momentId: moments.at(-1)?.id ?? '', side: 'after', scope });
  expect(plan.files.map((f) => [f.path, f.action])).toEqual([['b.ts', 'remove']]);
  expect(plan.skipped.map((s) => s.path)).toEqual(['locked/deep/older.ts', 'locked/old.ts']);
  await project.history.goBack(plan.id);
  expect(folder.paths()).toEqual(['a.ts', 'locked/deep/older.ts', 'locked/old.ts']);
  await project.stop();
});
