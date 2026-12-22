import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Actor } from '../shared';
import { ChangeAttribution } from './attribution';
import { toBytes } from './platform';
import { openMemoryProject } from './testing/project';

const agent = (id: string): Actor => ({ kind: 'agent', agentId: id, sessionId: id, name: id });
afterEach(() => vi.useRealTimers());

describe('whose change it is', () => {
  it('is the person only until their save is on the timeline', () => {
    const who = new ChangeAttribution();
    who.expect('a.ts', { kind: 'you' });
    expect(who.actorFor('a.ts').kind).toBe('you');
    who.happened('a.ts');
    expect(who.actorFor('a.ts').kind).toBe('outside');
    who.setWorking('ada', agent('ada'));
    expect(who.actorFor('a.ts')).toEqual(agent('ada'));
  });
  it('is the agent that runs a command, also when others work and just after it ended', () => {
    vi.useFakeTimers();
    const who = new ChangeAttribution();
    who.setWorking('ada', agent('ada'));
    who.setWorking('bob', agent('bob'));
    expect(who.actorFor('a.ts').kind).toBe('outside');
    who.setRunning('bob', agent('bob'));
    vi.advanceTimersByTime(60_000);
    expect(who.actorFor('a.ts')).toEqual(agent('bob'));
    who.setRunning('bob', null);
    vi.advanceTimersByTime(300);
    expect(who.actorFor('a.ts')).toEqual(agent('bob'));
    vi.advanceTimersByTime(1000);
    expect(who.actorFor('a.ts').kind).toBe('outside');
  });
});

it('stops being the person when their save did not work out', async () => {
  const { project, folder } = await openMemoryProject({ 'a.ts': 'one\n' });
  const { hash } = await project.files.read('a.ts');
  const write = folder.write.bind(folder);
  folder.write = async (path, bytes, over) => {
    folder.write = write;
    await write('a.ts', toBytes('from another program\n'));
    await write(path, bytes, over);
  };
  expect((await project.files.save({ path: 'a.ts', text: 'mine\n', baseHash: hash })).ok).toBe(false);
  await project.noticed([{ path: 'a.ts', type: 'changed', kind: 'file' }]);
  expect((await project.history.list({})).moments[0]?.actor.kind).toBe('outside');
});

describe('a file the person just saved', () => {
  const save = async () => {
    const { project, folder } = await openMemoryProject({ 'a.ts': 'one\n' });
    const { hash } = await project.files.read('a.ts');
    await project.files.save({ path: 'a.ts', text: 'mine\n', baseHash: hash });
    const newest = async () => (await project.history.list({})).moments[0];
    return { project, folder, newest };
  };
  it('stays theirs when the watcher comes with it a moment later', async () => {
    const { project, newest } = await save();
    const told: string[] = [];
    project.attribution.setWorking('ada', agent('ada'));
    project.history.record = async (_paths, actor) => {
      told.push(actor.kind);
      return null;
    };
    await project.noticed([{ path: 'a.ts', type: 'changed', kind: 'file' }]);
    expect(told).toEqual(['you']);
    expect((await newest())?.actor.kind).toBe('you');
  });
  it('belongs to somebody else as soon as they change it, even within the same second', async () => {
    const { project, folder, newest } = await save();
    project.attribution.setWorking('ada', agent('ada'));
    await folder.write('a.ts', toBytes('mine, and more by a command\n'));
    await project.noticed([{ path: 'a.ts', type: 'changed', kind: 'file' }]);
    expect((await newest())?.actor).toEqual(agent('ada'));
    expect((await project.history.list({})).moments[1]?.actor.kind).toBe('you');
  });
});
