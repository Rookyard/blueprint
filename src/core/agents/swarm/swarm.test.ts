import { describe, expect, it } from 'vitest';
import type { Swarm } from '../../../shared';
import type { MemoryFolder } from '../../platform/memory';
import { agentWorld, line, type Script, sleep, until } from '../testing';
import { overlapMessage, readSplit } from './brief';
import { merge3 } from './merge';

type World = Awaited<ReturnType<typeof agentWorld>>;
const member = (agentId: string, brief = `Part of ${agentId}`) => ({ agentId, brief, area: [] });
const now = async (world: World, id: string) => {
  const swarm = (await world.service.swarms()).find((s) => s.id === id);
  if (!swarm) throw new Error('no swarm');
  return swarm;
};
const over = async (world: World, id: string): Promise<Swarm> => {
  await until(async () => (await now(world, id)).status !== 'working', 'the swarm');
  return now(world, id);
};
const edit =
  (path: string, change: (text: string) => string): Script =>
  async ({ context }) => {
    const bytes = await context.folder.read(path);
    await context.writeFile(path, change(bytes ? new TextDecoder().decode(bytes) : ''));
  };
const shop = [
  'export function add(a: number, b: number) {',
  '  return a + b;',
  '}',
  '',
  'export function take(a: number, b: number) {',
  '  return a - b;',
  '}',
  '',
].join('\n');

describe('merging texts', () => {
  it('keeps both sides when they changed different lines', () => {
    expect(merge3('a\nb\nc\nd\n', 'A\nb\nc\nd\n', 'a\nb\nc\nD\n')).toEqual({
      ok: true,
      text: 'A\nb\nc\nD\n',
    });
  });
  it('keeps Windows line endings', () => {
    expect(merge3('a\r\nb\r\nc\r\n', 'A\nb\nc\n', 'a\r\nb\r\nC\r\n')).toEqual({
      ok: true,
      text: 'A\r\nb\r\nC\r\n',
    });
  });
  it('never picks a side when both changed one line', () => {
    const both = merge3('a\nb\n', 'mine\nb\n', 'theirs\nb\n', { mine: 'Ada', theirs: 'project' });
    expect(both).toEqual({
      ok: false,
      marked: '<<<<<<< Ada\nmine\n=======\ntheirs\n>>>>>>> project\nb\n',
    });
  });
  it('is random-proof: a clean merge has every change of both sides', () => {
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let round = 0; round < 400; round++) {
      const base = Array.from({ length: 12 }, (_, i) => `line ${i}`);
      const change = (who: string) => {
        const at = random(12);
        return { at, lines: base.map((l, i) => (i === at ? `${who} ${round}` : l)) };
      };
      const [a, b] = [change('a'), change('b')];
      const both = merge3(base.join('\n'), a.lines.join('\n'), b.lines.join('\n'));
      if (both.ok) {
        expect(both.text).toContain(`a ${round}`);
        expect(both.text).toContain(`b ${round}`);
      } else expect(Math.abs(a.at - b.at)).toBeLessThanOrEqual(1);
    }
  });
});

describe('a swarm in one folder', () => {
  it('tells everyone the goal, their part and what the others do', async () => {
    const heard: Record<string, string> = {};
    const listen: Script = async ({ context, input }) => {
      heard[context.agent.id] = input.text;
    };
    const world = await agentWorld({ scripts: { a: listen, b: listen } });
    const swarm = await world.service.startSwarm({
      goal: 'Better tea',
      workspace: 'shared',
      members: [{ agentId: 'a', brief: 'The timer', area: ['src/timer'] }, member('b', 'The shelf')],
    });
    const done = await over(world, swarm.id);
    expect(done.status).toBe('done');
    expect(done.members.map((m) => m.state)).toEqual(['done', 'done']);
    expect(heard.a).toContain('Better tea');
    expect(heard.a).toContain('Your part: The timer');
    expect(heard.a).toContain('Stay in: src/timer');
    expect(heard.a).toContain('b: The shelf');
    expect(heard.b).toContain('a: The timer (in src/timer)');
    // The person sees their own words, and can look up the rest.
    const [you] = await world.service.transcript(done.members[0]?.sessionId ?? '');
    expect(you).toMatchObject({ type: 'you', input: { text: 'The timer' }, told: heard.a });
    const point = await world.project.history.get(done.momentId ?? '');
    expect(point).toMatchObject({ kind: 'checkpoint', title: 'Before the swarm: Better tea' });
  });

  it('runs only as many at once as the person allows, and shows who waits', async () => {
    let running = 0;
    let most = 0;
    const work: Script = async () => {
      running++;
      most = Math.max(most, running);
      await sleep(25);
      running--;
    };
    const world = await agentWorld({
      scripts: { a: work, b: work, c: work, d: work, e: work },
      settings: (s) => {
        s.agents.maxAtOnce = 2;
      },
    });
    const swarm = await world.service.startSwarm({
      goal: 'Go',
      workspace: 'shared',
      members: ['a', 'b', 'c', 'd', 'e'].map((id) => member(id)),
    });
    expect(swarm.members.map((m) => m.state)).toEqual([
      'working',
      'working',
      'waiting',
      'waiting',
      'waiting',
    ]);
    const done = await over(world, swarm.id);
    expect(most).toBe(2);
    expect(done.members.every((m) => m.state === 'done')).toBe(true);
  });

  it('goes on when one fails, and says plainly when a limit was reached', async () => {
    const world = await agentWorld({
      scripts: {
        a: async () => {
          throw new Error('It crashed.');
        },
        b: async () => ({ reason: 'limit', message: 'You reached your weekly limit. It resets on Monday.' }),
        c: async ({ context }) => context.say(line('Done')),
      },
    });
    const { id } = await world.service.startSwarm({
      goal: 'Go',
      workspace: 'shared',
      members: ['a', 'b', 'c'].map((a) => member(a)),
    });
    const done = await over(world, id);
    expect(done.members.map((m) => [m.state, m.problem])).toEqual([
      ['failed', 'It crashed.'],
      ['limit', 'You reached your weekly limit. It resets on Monday.'],
      ['done', undefined],
    ]);
    // Nobody else was started to get around the limit.
    expect(world.started).toEqual({ a: 1, b: 1, c: 1 });
  });

  it('notices two agents in one function and tells the later one', async () => {
    const heard: string[] = [];
    const world = await agentWorld({
      files: { 'shop.ts': shop },
      scripts: {
        a: edit('shop.ts', (t) => t.replace('a + b', 'b + a')),
        b: async (turn) => {
          heard.push(turn.input.text);
          if (turn.count > 0) return;
          await sleep(60);
          await edit('shop.ts', (t) => t.replace('b + a', 'Math.round(b + a)'))(turn);
        },
      },
    });
    const { id } = await world.service.startSwarm({
      goal: 'Go',
      workspace: 'shared',
      members: [member('a'), member('b')],
    });
    const done = await over(world, id);
    const [first, second] = done.members;
    expect(done.overlaps).toEqual([
      {
        path: 'shop.ts',
        symbolId: 'shop.ts#add',
        sessionIds: [first?.sessionId, second?.sessionId],
        settled: true,
      },
    ]);
    expect(heard).toHaveLength(2);
    expect(heard[1]).toBe(overlapMessage([{ path: 'shop.ts', name: 'add', who: ['a'] }]));
    // Its way back to what it did stays, though the check itself changed nothing.
    const moment = await world.project.history.get(second?.momentId ?? '');
    expect(moment?.files.map((f) => f.path)).toEqual(['shop.ts']);
    const items = await world.service.transcript(second?.sessionId ?? '');
    expect(items.filter((i) => i.type === 'you' && i.from === 'app')).toHaveLength(1);
  });

  it('only mentions it when they changed different functions of one file', async () => {
    const world = await agentWorld({
      files: { 'shop.ts': shop },
      scripts: {
        a: edit('shop.ts', (t) => t.replace('a + b', 'b + a')),
        b: async (turn) => {
          await sleep(60);
          await edit('shop.ts', (t) => t.replace('a - b', '-b + a'))(turn);
        },
      },
    });
    const { id } = await world.service.startSwarm({
      goal: 'Go',
      workspace: 'shared',
      members: [member('a'), member('b')],
    });
    const done = await over(world, id);
    expect(done.overlaps).toMatchObject([{ path: 'shop.ts', settled: true }]);
    expect(done.overlaps[0]?.symbolId).toBeUndefined();
    expect(await world.text('shop.ts')).toContain('b + a');
    expect(await world.text('shop.ts')).toContain('-b + a');
  });

  it('says nothing when everyone keeps to their own files', async () => {
    const world = await agentWorld({
      scripts: { a: edit('a.md', () => 'a'), b: edit('b.md', () => 'b') },
    });
    const { id } = await world.service.startSwarm({
      goal: 'Go',
      workspace: 'shared',
      members: [member('a'), member('b')],
    });
    const done = await over(world, id);
    expect(done.overlaps).toEqual([]);
    expect(done.members.map((m) => m.changed)).toEqual([['a.md'], ['b.md']]);
  });

  it('stops everyone, the waiting ones too', async () => {
    const forever: Script = async ({ stopped }) => {
      while (!stopped()) await sleep(5);
    };
    const world = await agentWorld({
      scripts: { a: forever, b: forever, c: forever },
      settings: (s) => {
        s.agents.maxAtOnce = 2;
      },
    });
    const { id } = await world.service.startSwarm({
      goal: 'Go',
      workspace: 'shared',
      members: ['a', 'b', 'c'].map((a) => member(a)),
    });
    await sleep(20);
    await world.service.stopSwarm(id);
    const stopped = await now(world, id);
    expect(stopped.status).toBe('stopped');
    await until(async () => (await now(world, id)).members.every((m) => m.state === 'stopped'));
    expect(world.started.c).toBeUndefined();
  });

  it('works again when the person goes on with one that was stopped, without waking the others', async () => {
    const started: string[] = [];
    const work: Script = async ({ context, stopped }) => {
      const first = started.push(context.agent.id) === 1;
      while (first && !stopped()) await sleep(5);
    };
    const world = await agentWorld({
      scripts: { a: work, b: work },
      settings: (s) => {
        s.agents.maxAtOnce = 1;
      },
    });
    const { id } = await world.service.startSwarm({
      goal: 'Go',
      workspace: 'shared',
      members: [member('a'), member('b')],
    });
    await until(() => started.length === 1, 'the first one');
    await world.service.stopSwarm(id);
    await until(async () => (await now(world, id)).members[0]?.state === 'stopped', 'the stop');
    const { members } = await now(world, id);
    await world.service.retry(members[0]?.sessionId ?? '');
    expect((await now(world, id)).status).toBe('working');
    const done = await over(world, id);
    expect(done.status).toBe('done');
    expect(done.members.map((m) => m.state)).toEqual(['done', 'stopped']);
    expect(started).toEqual(['a', 'a']);
  });

  it('is listed after a restart, and nothing in it still claims to work', async () => {
    const world = await agentWorld({
      scripts: {
        a: async ({ stopped }) => {
          while (!stopped()) await sleep(5);
        },
      },
    });
    const { id } = await world.service.startSwarm({
      goal: 'Go',
      workspace: 'shared',
      members: [member('a')],
    });
    // What's on the disk while it works is also what's there after a crash.
    const file = 'chats/swarms.json';
    await until(async () => (await world.data.read(file)) !== null, 'the first save');
    const saved = await world.data.read(file);
    await world.close();
    if (saved) await world.data.write(file, saved);
    const again = await agentWorld({
      folder: world.folder,
      data: world.data,
      scripts: { a: edit('late.md', () => 'late') },
    });
    const swarm = await now(again, id);
    expect(swarm.status).toBe('stopped');
    expect(swarm.members[0]).toMatchObject({
      state: 'stopped',
      problem: 'The app was closed while this was going on.',
    });
    // Going on with it works, and what it changes still counts as the swarm's.
    await again.service.retry(swarm.members[0]?.sessionId ?? '');
    expect(await over(again, id)).toMatchObject({
      status: 'done',
      members: [{ state: 'done', problem: undefined, changed: ['late.md'] }],
    });
  });
});

describe('own copies', () => {
  const start = (world: World, ids: string[], more = {}) =>
    world.service.startSwarm({
      goal: 'Go',
      workspace: 'own-copy',
      members: ids.map((id) => member(id)),
      ...more,
    });

  it('leaves the project alone until the work is brought in, then adds one moment', async () => {
    const world = await agentWorld({
      files: { 'shop.ts': shop, 'old.md': 'old' },
      scripts: {
        a: async (turn) => {
          await edit('shop.ts', (t) => t.replace('a + b', 'b + a'))(turn);
          await edit('new.md', () => 'new')(turn);
          await turn.context.removeFile('old.md');
          await turn.context.addNote({ path: 'shop.ts', title: 'Turned around' });
        },
      },
    });
    const { id } = await start(world, ['a']);
    const done = await over(world, id);
    expect(done.status).toBe('merging');
    const [m] = done.members;
    expect(m?.changed).toEqual(['new.md', 'old.md', 'shop.ts']);
    expect(await world.text('shop.ts')).toBe(shop);
    expect(await world.project.notes.list()).toEqual([]);

    const result = await world.service.mergeMember(id, m?.sessionId ?? '');
    expect(result).toEqual({ merged: ['new.md', 'old.md', 'shop.ts'], conflicts: [] });
    expect(await world.text('shop.ts')).toContain('b + a');
    expect(await world.text('old.md')).toBeNull();
    const after = await now(world, id);
    expect(after.status).toBe('done');
    const moment = await world.project.history.get(after.members[0]?.momentId ?? '');
    expect(moment?.files.map((f) => f.path).sort()).toEqual(['new.md', 'old.md', 'shop.ts']);
    expect((await world.project.notes.list())[0]).toMatchObject({ momentId: moment?.id });
  });

  it('puts two agents and the person together in one file', async () => {
    const world = await agentWorld({
      files: { 'x.txt': 'a\nb\nc\nd\ne\nf\ng\n' },
      scripts: {
        a: edit('x.txt', (t) => t.replace('a\n', 'A\n')),
        b: edit('x.txt', (t) => t.replace('g\n', 'G\n')),
      },
    });
    const { id } = await start(world, ['a', 'b']);
    const done = await over(world, id);
    const read = await world.project.files.read('x.txt');
    await world.project.files.save({
      path: 'x.txt',
      text: (read.text ?? '').replace('d\n', 'by hand\n'),
      baseHash: read.hash,
    });
    for (const m of done.members) {
      const { conflicts } = await world.service.mergeMember(id, m.sessionId ?? '');
      expect(conflicts).toEqual([]);
    }
    expect(await world.text('x.txt')).toBe('A\nb\nc\nby hand\ne\nf\nG\n');
  });

  it('shows a clash and overwrites nothing, whatever the person picks later', async () => {
    const clash = async () => {
      const world = await agentWorld({
        files: { 'x.txt': 'a\nb\n', 'y.txt': 'y\n' },
        scripts: {
          a: async (turn) => {
            if (turn.count > 0) {
              const text = new TextDecoder().decode((await turn.context.folder.read('x.txt')) ?? undefined);
              await turn.context.writeFile('x.txt', text.includes('<<<<<<<') ? 'both\nb\n' : 'no marks');
              return;
            }
            await edit('x.txt', () => 'agent\nb\n')(turn);
            await edit('y.txt', () => 'Y\n')(turn);
          },
        },
      });
      const { id } = await start(world, ['a']);
      const session = (await over(world, id)).members[0]?.sessionId ?? '';
      await world.folder.write('x.txt', new TextEncoder().encode('hand\nb\n'));
      await world.project.changed([{ path: 'x.txt', type: 'changed', kind: 'file', actor: { kind: 'you' } }]);
      expect(await world.service.mergeMember(id, session)).toEqual({
        merged: ['y.txt'],
        conflicts: ['x.txt'],
      });
      expect(await world.text('x.txt')).toBe('hand\nb\n');
      expect((await now(world, id)).members[0]?.conflicts).toEqual(['x.txt']);
      expect(await world.service.conflict(id, session, 'x.txt')).toEqual({
        path: 'x.txt',
        project: 'hand\nb\n',
        agent: 'agent\nb\n',
      });
      return { world, id, session };
    };
    const one = await clash();
    await one.world.service.settleConflict(one.id, one.session, 'x.txt', 'project');
    expect(await one.world.text('x.txt')).toBe('hand\nb\n');
    expect(await now(one.world, one.id)).toMatchObject({ status: 'done', members: [{ conflicts: [] }] });

    const two = await clash();
    await two.world.service.settleConflict(two.id, two.session, 'x.txt', 'agent');
    expect(await two.world.text('x.txt')).toBe('agent\nb\n');
    const [last] = (await two.world.project.history.list({ limit: 1 })).moments;
    expect((await two.world.project.history.fileAt(last?.id ?? '', 'x.txt', 'before')).text).toBe(
      'hand\nb\n',
    );

    const three = await clash();
    await three.world.service.settleConflict(three.id, three.session, 'x.txt', 'ask');
    await until(async () => (await now(three.world, three.id)).status === 'merging');
    expect(await three.world.text('x.txt')).toBe('hand\nb\n');
    expect(await three.world.service.mergeMember(three.id, three.session)).toEqual({
      merged: ['x.txt'],
      conflicts: [],
    });
    expect(await three.world.text('x.txt')).toBe('both\nb\n');
  });

  it('never brings in a file that still has both versions between marks', async () => {
    let turns = 0;
    const world = await agentWorld({
      files: { 'x.txt': 'a\nb\n' },
      scripts: {
        a: async (turn) => {
          // The second time it gets both versions to put together, and gives up.
          if (++turns === 1) await edit('x.txt', () => 'agent\nb\n')(turn);
          return { reason: turns === 1 ? 'done' : 'failed' };
        },
      },
    });
    const { id } = await start(world, ['a']);
    const sessionId = (await over(world, id)).members[0]?.sessionId ?? '';
    await world.folder.write('x.txt', new TextEncoder().encode('person\nb\n'));
    await world.project.changed([{ path: 'x.txt', type: 'changed', kind: 'file', actor: { kind: 'you' } }]);
    expect(await world.service.mergeMember(id, sessionId)).toMatchObject({ conflicts: ['x.txt'] });
    await world.service.settleConflict(id, sessionId, 'x.txt', 'ask');
    await until(async () => (await now(world, id)).members[0]?.state === 'failed', 'giving up');
    const again = await world.service.mergeMember(id, sessionId);
    expect(again).toMatchObject({ merged: [], conflicts: ['x.txt'] });
    expect(await world.text('x.txt')).toBe('person\nb\n');
  });

  it('leaves a file alone that the person saves at the very moment it comes in', async () => {
    const world = await agentWorld({
      files: { 'x.txt': 'a\nb\n', 'y.txt': 'y\n' },
      scripts: { a: edit('x.txt', () => 'agent\nb\n') },
    });
    const { id } = await start(world, ['a']);
    const session = (await over(world, id)).members[0]?.sessionId ?? '';
    const write = world.folder.write.bind(world.folder);
    world.folder.write = async (path, bytes, over) => {
      world.folder.write = write;
      await write(path, new TextEncoder().encode('hand\nb\n'));
      await write(path, bytes, over);
    };
    expect(await world.service.mergeMember(id, session)).toEqual({ merged: [], conflicts: ['x.txt'] });
    expect(await world.text('x.txt')).toBe('hand\nb\n');
  });

  it('counts a file the person removed as a clash, and one both removed as settled', async () => {
    const world = await agentWorld({
      files: { 'x.txt': 'x', 'y.txt': 'y' },
      scripts: {
        a: async (turn) => {
          await edit('x.txt', () => 'better')(turn);
          await turn.context.removeFile('y.txt');
        },
      },
    });
    const { id } = await start(world, ['a']);
    const session = (await over(world, id)).members[0]?.sessionId ?? '';
    await world.folder.remove('x.txt');
    await world.folder.remove('y.txt');
    expect(await world.service.mergeMember(id, session)).toEqual({ merged: [], conflicts: ['x.txt'] });
    expect(await world.text('x.txt')).toBeNull();
  });

  it('never copies private files git ignores, unless the person said so', async () => {
    const seen: Array<string[]> = [];
    const files = {
      '.gitignore': '.env*\ndist/\n!.env.example\n',
      '.env': 'KEY=secret',
      '.env.example': 'KEY=',
      'dist/out.js': 'x',
      'node_modules/p/index.js': 'x',
      'web/.gitignore': 'local.key\n',
      'web/local.key': 'secret',
      'a.ts': 'a',
    };
    const look: Script = async ({ context }) => {
      const all = (context.folder as unknown as { parent: MemoryFolder }).parent.paths();
      seen.push(all.filter((p) => p.includes(context.sessionId)).map((p) => p.split('/project/')[1] ?? ''));
    };
    const world = await agentWorld({ files, scripts: { a: look } });
    const plan = await world.service.planCopy();
    expect(plan).toMatchObject({ files: 4, leftOut: ['.env', 'web/local.key'] });
    await over(world, (await start(world, ['a'])).id);
    await over(world, (await start(world, ['a'], { alsoCopy: ['.env'] })).id);
    const names = seen.map((s) => s.filter((p) => p && !p.startsWith('copy.json')).sort());
    expect(names[0]).toEqual(['.env.example', '.gitignore', 'a.ts', 'web/.gitignore']);
    expect(names[1]).toContain('.env');
  });

  it('asks about private files git was never told about, and brings changes to them back', async () => {
    const seen: string[] = [];
    const world = await agentWorld({
      files: { '.env': 'KEY=secret', 'certs/site.pem': 'secret', 'a.ts': 'a', 'secrets.ts': 'code' },
      scripts: {
        a: async ({ context }) => {
          const env = await context.folder.read('.env');
          seen.push(env ? new TextDecoder().decode(env) : 'none');
          expect(await context.folder.read('secrets.ts')).not.toBeNull();
          if (env) await context.writeFile('.env', 'KEY=new');
          await context.writeFile('made/.env', 'KEY=made');
        },
      },
    });
    expect((await world.service.planCopy()).leftOut).toEqual(['.env', 'certs/site.pem']);
    const first = await over(world, (await start(world, ['a'])).id);
    const merged = await world.service.mergeMember(first.id, first.members[0]?.sessionId ?? '');
    expect(merged).toEqual({ merged: ['made/.env'], conflicts: [] });
    expect(await world.text('.env')).toBe('KEY=secret');
    const second = await over(world, (await start(world, ['a'], { alsoCopy: ['.env'] })).id);
    await world.service.mergeMember(second.id, second.members[0]?.sessionId ?? '');
    expect(await world.text('.env')).toBe('KEY=new');
    expect(seen).toEqual(['none', 'KEY=secret']);
  });

  it('keeps finished work through a restart, and clears the copy afterwards', async () => {
    const world = await agentWorld({
      files: { 'x.txt': 'a' },
      scripts: { a: edit('x.txt', () => 'agent') },
    });
    const { id } = await start(world, ['a']);
    const session = (await over(world, id)).members[0]?.sessionId ?? '';
    await world.close();
    const again = await agentWorld({
      folder: world.folder,
      data: world.data,
      scripts: { a: async () => {} },
    });
    expect((await now(again, id)).status).toBe('merging');
    expect(await again.service.mergeMember(id, session)).toEqual({ merged: ['x.txt'], conflicts: [] });
    await again.service.clearSwarm(id);
    expect(again.data.paths().filter((p) => p.startsWith('copies/'))).toEqual([]);
    expect((await again.service.sessions())[0]).toMatchObject({ workspace: 'shared', swarmId: undefined });
  });
});

describe('suggesting a split', () => {
  it('reads the parts out of an answer, and changes nothing', async () => {
    const tried: string[] = [];
    const world = await agentWorld({
      files: { 'a.ts': 'a' },
      scripts: {
        a: async ({ context }) => {
          await context.writeFile('a.ts', 'changed').catch((e: Error) => tried.push(e.message));
          context.say(
            line(
              'Here [you] go:\n```json\n[{"brief":"One","area":["src"]},{"brief":"Two","area":["../x"]}]\n```',
            ),
          );
        },
      },
    });
    expect(await world.service.suggestSplit({ agentId: 'a', goal: 'Go', parts: 2 })).toEqual([
      { brief: 'One', area: ['src'] },
      { brief: 'Two', area: [] },
    ]);
    expect(tried).toHaveLength(1);
    expect(await world.text('a.ts')).toBe('a');
    expect(await world.service.sessions()).toEqual([]);
  });
  it('says what to do when the agent could not start', async () => {
    const world = await agentWorld({
      scripts: { a: async () => ({ reason: 'failed', message: 'Not signed in.', hint: 'Sign in first.' }) },
    });
    await expect(world.service.suggestSplit({ agentId: 'a', goal: 'Go', parts: 2 })).rejects.toMatchObject({
      message: 'Not signed in.',
      hint: 'Sign in first.',
    });
  });
  it('knows when there is nothing usable', () => {
    expect(readSplit('Sorry, no idea [1].')).toBeNull();
    expect(readSplit('')).toBeNull();
  });
});
