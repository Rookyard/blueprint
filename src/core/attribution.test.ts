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
  });
  it('stays announced by whoever spoke last when an agent is done with it', () => {
    const who = new ChangeAttribution();
    who.expect('a.ts', agent('ada'));
    who.expect('a.ts', agent('bob'));
    who.forget('a.ts', agent('ada'));
    expect(who.actorFor('a.ts')).toEqual(agent('bob'));
    who.forget('a.ts', agent('bob'));
    expect(who.actorFor('a.ts')).toEqual({ kind: 'outside' });
  });
  it('only says that an agent was working when nothing shows that the agent did it', () => {
    const who = new ChangeAttribution();
    who.setWorking('ada', agent('ada'));
    who.setWorking('ada-2', { ...agent('ada'), sessionId: 'ada-2' } as Actor);
    expect(who.actorFor('a.ts')).toEqual({ kind: 'outside', while: [{ agentId: 'ada', name: 'ada' }] });
    who.setWorking('bob', agent('bob'));
    expect(who.actorFor('a.ts')).toMatchObject({
      kind: 'outside',
      while: [{ name: 'ada' }, { name: 'bob' }],
    });
    for (const id of ['ada', 'ada-2', 'bob']) who.setWorking(id, null);
    expect(who.actorFor('a.ts')).toEqual({ kind: 'outside' });
  });
  it('is the agent in the middle of changing that file, however long it takes', () => {
    vi.useFakeTimers();
    const who = new ChangeAttribution();
    who.setWorking('ada', agent('ada'));
    who.setWriting('ada', agent('ada'), ['a.ts']);
    vi.advanceTimersByTime(60_000);
    expect(who.actorFor('a.ts')).toEqual(agent('ada'));
    expect(who.actorFor('b.ts').kind).toBe('outside');
    who.setWorking('bob', agent('bob'));
    who.setWriting('bob', agent('bob'), ['a.ts']);
    expect(who.isContested('a.ts')).toBe(true);
    who.setWorking('bob', null);
    who.setWriting('ada', agent('ada'), []);
    expect(who.actorFor('a.ts').kind).toBe('outside');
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
    const during = { kind: 'outside', while: [{ agentId: 'ada', name: 'ada' }] };
    await vi.waitFor(async () => expect((await newest())?.actor).toEqual(during));
    expect((await project.history.list({})).moments[1]?.actor.kind).toBe('you');
  });
});

describe('a change nobody announced while an agent works', () => {
  const start = async () => {
    const world = await openMemoryProject({ 'a.ts': 'one\n' });
    const { project, folder, emitter } = world;
    project.attribution.setWorking('ada', agent('ada'));
    await project.history.beginTurn({ sessionId: 'ada', actor: agent('ada'), title: 'Build it' });
    const told: Actor[] = [];
    emitter.on('files:changed', (changes) => void told.push(...changes.map((c) => c.actor)));
    await folder.write('a.ts', toBytes('two\n'));
    return { ...world, told };
  };
  it('is another program that was at it while the agent worked, also when the turn just ended', async () => {
    const { project, told } = await start();
    await project.noticed([{ path: 'a.ts', type: 'changed', kind: 'file' }]);
    await project.history.endTurn('ada');
    project.attribution.setWorking('ada', null);
    const during = { kind: 'outside', while: [{ agentId: 'ada', name: 'ada' }] };
    await vi.waitFor(async () =>
      expect((await project.history.list({})).moments[0]).toMatchObject({ kind: 'outside', actor: during }),
    );
    expect(told).toEqual([during]);
  });
  it('is the agent when it says so a moment after the folder watcher', async () => {
    const { project, told } = await start();
    await project.noticed([{ path: 'a.ts', type: 'changed', kind: 'file' }]);
    await project.changed([{ path: 'a.ts', type: 'changed', kind: 'file', actor: agent('ada') }]);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(told).toEqual([agent('ada')]);
    const { moments } = await project.history.list({});
    expect(moments.map((m) => m.kind)).toEqual(['agent-turn', 'start']);
  });
  it('still reaches everyone when the timeline came across it first', async () => {
    const { project, told } = await start();
    await project.noticed([{ path: 'a.ts', type: 'changed', kind: 'file' }]);
    await project.history.checkpoint('Before lunch');
    await vi.waitFor(() => expect(told).toHaveLength(1));
    expect(told[0]?.kind).toBe('outside');
    expect((await project.history.list({})).moments).toHaveLength(3);
  });
});
