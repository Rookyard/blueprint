import { describe, expect, it, vi } from 'vitest';
import { AppError, type ChatItem } from '../../../shared';
import type { MemoryFolder } from '../../platform/memory';
import type { AskInput } from '../../ports';
import { agentWorld, line, type Script, sleep, until } from '../testing';
import { OUTPUT_SHOWN } from './talk';

const options: AskInput['options'] = [
  { id: 'yes', label: 'Yes', meaning: 'allow' },
  { id: 'always', label: 'Always', meaning: 'always' },
  { id: 'no', label: 'No', meaning: 'deny' },
];
const say: Script = async ({ context }) => context.say(line('Hello'));
const of = <T extends ChatItem['type']>(items: ChatItem[], type: T) =>
  items.filter((i): i is Extract<ChatItem, { type: T }> => i.type === type);

describe('a conversation', () => {
  it('keeps what was said, names itself and puts a turn on the timeline', async () => {
    const world = await agentWorld({
      files: { 'a.ts': 'one\n' },
      scripts: {
        a: async ({ context }) => {
          context.say(line('Changing it'));
          await context.writeFile('a.ts', 'one\ntwo\n');
        },
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Add a second line, please\nThanks' });
    const session = await world.idle(id);
    expect(session.title).toBe('Add a second line, please');
    expect(session.projectId).toBe(world.project.id);
    const items = await world.service.transcript(id);
    expect(items.map((i) => i.type)).toEqual(['you', 'agent', 'turn-end']);
    const [end] = of(items, 'turn-end');
    const moment = await world.project.history.get(end?.momentId ?? '');
    expect(moment?.files.map((f) => f.path)).toEqual(['a.ts']);
    expect(moment?.actor).toMatchObject({ kind: 'agent', sessionId: id });
  });

  it('writes a file back in the encoding and with the line endings it had', async () => {
    const latin = (text: string) => Uint8Array.from([...text].map((c) => c.charCodeAt(0)));
    let world: Awaited<ReturnType<typeof agentWorld>> | null = null;
    world = await agentWorld({
      files: { 'mark.cs': '\ufeffone\r\ntwo\r\n' },
      scripts: {
        a: async ({ context }) => {
          // What an agent program gets to see has no mark in it, and it answers with plain line ends.
          await context.folder.read('mark.cs');
          await context.writeFile('mark.cs', 'one\ntwo\nthree\n');
          await context.writeFile('mark.cs', 'one\ntwo\nthree\nfour\n');
          await context.folder.read('old.txt');
          await context.writeFile('old.txt', 'caf\u00e9 noir\n');
        },
      },
    });
    await world.folder.write('old.txt', latin('caf\u00e9\r\n'));
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Go' });
    expect((await world.idle(id)).status).toBe('ready');
    const { folder } = world;
    expect(await folder.read('mark.cs')).toEqual(
      new TextEncoder().encode('\ufeffone\r\ntwo\r\nthree\r\nfour\r\n'),
    );
    expect(await folder.read('old.txt')).toEqual(latin('caf\u00e9 noir\r\n'));
  });

  it('is there again after the app was closed, and the agent hears what was said before', async () => {
    const first = await agentWorld({ files: { 'a.ts': 'x' }, scripts: { a: say } });
    const { id } = await first.service.start({ agentId: 'a' });
    await first.service.send(id, { text: 'Remember the blue kettle' });
    await first.idle(id);
    await first.close();

    let heard = '';
    const second = await agentWorld({
      folder: first.folder,
      data: first.data,
      scripts: {
        a: async ({ input }) => {
          heard = input.text;
        },
      },
    });
    const [session] = await second.service.sessions();
    expect(session).toMatchObject({ id, title: 'Remember the blue kettle', status: 'ready' });
    await second.service.send(id, { text: 'Which kettle?' });
    await second.idle(id);
    expect(heard).toContain('Remember the blue kettle');
    expect(heard).toContain('You: Hello');
    expect(heard.endsWith('Which kettle?')).toBe(true);
    const yous = of(await second.service.transcript(id), 'you');
    expect(yous.map((y) => y.input.text)).toEqual(['Remember the blue kettle', 'Which kettle?']);
  });

  it('gives a program its own way to pick up where it left off', async () => {
    const world = await agentWorld({
      scripts: {
        a: async ({ context }) => context.remember?.('token-1'),
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Hi' });
    await world.idle(id);
    await world.close();
    let heard = '';
    const again = await agentWorld({
      folder: world.folder,
      data: world.data,
      session: () => ({ resumed: true }),
      scripts: {
        a: async ({ input }) => {
          heard = input.text;
        },
      },
    });
    await again.service.send(id, { text: 'And now' });
    await again.idle(id);
    expect(again.contexts[0]?.resume).toBe('token-1');
    expect(heard).toBe('And now');
  });

  it('survives a damaged log and a missing index', async () => {
    const world = await agentWorld({ scripts: { a: say } });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'One' });
    await world.idle(id);
    await world.close();
    const data = world.data as MemoryFolder;
    await data.write('chats/index.json', new TextEncoder().encode('[{"sess'));
    await data.append(`chats/${id}.jsonl`, new TextEncoder().encode('\n{"item":{"id":"x","ty'));
    const again = await agentWorld({ folder: world.folder, data, scripts: { a: say } });
    expect((await again.service.sessions()).map((s) => s.id)).toEqual([id]);
    await again.service.send(id, { text: 'Two' });
    await again.idle(id);
    await again.close();
    const third = await agentWorld({ folder: world.folder, data, scripts: { a: say } });
    const items = await third.service.transcript(id);
    expect(of(items, 'you').map((y) => y.input.text)).toEqual(['One', 'Two']);
  });

  it('says so when the app went away in the middle of a turn', async () => {
    const world = await agentWorld({
      scripts: {
        a: async ({ context }) => {
          context.say(line('Working on it'));
          await sleep(100_000);
        },
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Go' });
    // No goodbye: the disk is read as it is at this moment.
    await until(async () => Boolean(await world.data.read('chats/index.json')), 'the index');
    await sleep(450);
    const again = await agentWorld({ folder: world.folder, data: world.data, scripts: { a: say } });
    expect((await again.service.sessions())[0]?.status).toBe('ready');
    expect(of(await again.service.transcript(id), 'turn-end')[0]?.reason).toBe('stopped');
  });

  it('keeps an error in the conversation and tries the same request again', async () => {
    let fail = true;
    const heard: string[] = [];
    const world = await agentWorld({
      scripts: {
        a: async ({ input }) => {
          heard.push(input.text);
          if (fail) throw new Error('The network went away.');
        },
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Do it' });
    expect(await world.idle(id)).toMatchObject({
      status: 'failed',
      problem: { message: 'The network went away.' },
    });
    fail = false;
    await world.service.retry(id);
    await until(async () => (await world.idle(id)).status === 'ready');
    const items = await world.service.transcript(id);
    expect(items.map((i) => i.type)).toEqual(['you', 'turn-end', 'turn-end']);
    expect(heard).toEqual(['Do it', 'Do it']);
    expect(world.started.a).toBe(2);
  });

  it('says why when the program cannot start', async () => {
    const world = await agentWorld({ scripts: { a: say } });
    const broken = world.service as unknown as { host: { drivers: Array<{ start: unknown }> } };
    const [driver] = broken.host.drivers;
    if (driver) driver.start = async () => Promise.reject(new Error("The program isn't installed."));
    const { id } = await world.service.start({ agentId: 'a' });
    expect((await world.idle(id)).problem?.message).toBe("The program isn't installed.");
  });

  it('sends messages written meanwhile, one after the other', async () => {
    const heard: string[] = [];
    const world = await agentWorld({
      scripts: {
        a: async ({ input }) => {
          heard.push(input.text);
          await sleep(30);
        },
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'One' });
    await world.service.send(id, { text: 'Two' });
    await world.service.send(id, { text: 'Three' });
    await world.service.send(id, { text: 'Four' });
    const queue = (await world.service.sessions())[0]?.queue;
    expect(queue?.map((q) => q.input.text)).toEqual(['Two', 'Three', 'Four']);
    await world.service.unqueue(id, queue?.[1]?.id ?? '');
    await until(() => heard.length === 3);
    await world.idle(id);
    expect(heard).toEqual(['One', 'Two', 'Four']);
    expect((await world.service.sessions())[0]?.queue).toBeUndefined();
  });

  it('batches quick updates and keeps the newest', async () => {
    const world = await agentWorld({
      scripts: {
        a: async ({ context }) => {
          for (let i = 0; i <= 200; i++) context.say(line('x'.repeat(i), i < 200, 'stream'));
          await sleep(40);
        },
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Go' });
    await world.idle(id);
    const sent = world.events.filter(
      ([name, p]) =>
        name === 'agents:items' && (p as { items: ChatItem[] }).items.some((i) => i.id === 'stream'),
    );
    expect(sent.length).toBeLessThan(4);
    expect(of(await world.service.transcript(id), 'agent')[0]?.text).toHaveLength(200);
  });

  it('shortens a long output and still has all of it, after a restart too', async () => {
    const output = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join('\n');
    const world = await agentWorld({
      scripts: {
        a: async ({ context }) =>
          context.say({
            id: 'run',
            at: '',
            type: 'tool',
            kind: 'run',
            title: 'npm test',
            status: 'done',
            places: [],
            edits: [],
            output,
          }),
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Go' });
    await world.idle(id);
    const [tool] = of(await world.service.transcript(id), 'tool');
    expect(tool?.output?.length).toBeLessThan(OUTPUT_SHOWN + 100);
    expect(tool?.outputLength).toBe(output.length);
    expect(await world.service.output(id, 'run')).toBe(output);
    await world.close();
    const again = await agentWorld({ folder: world.folder, data: world.data, scripts: { a: say } });
    expect(await again.service.output(id, 'run')).toBe(output);
  });

  it('keeps the texts of edits once, and gives them back whole', async () => {
    const texts = [1, 2, 3].map((n) => `version ${n}\n${'const x = 1;\n'.repeat(400)}`);
    const world = await agentWorld({
      scripts: {
        a: async ({ context }) => {
          for (let i = 1; i < 3; i++) {
            context.say({
              id: `edit${i}`,
              at: '',
              type: 'tool',
              kind: 'edit',
              title: 'Edit',
              status: 'done',
              places: [],
              edits: [{ path: 'a.ts', before: texts[i - 1] ?? '', after: texts[i] ?? '' }],
            });
          }
        },
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Go' });
    await world.idle(id);
    await world.close();
    const log = new TextDecoder().decode((await world.data.read(`chats/${id}.jsonl`)) ?? undefined);
    expect(log.split('version 2').length - 1).toBe(1);
    const again = await agentWorld({ folder: world.folder, data: world.data, scripts: { a: say } });
    const [first, second] = of(await again.service.transcript(id), 'tool');
    expect(first?.edits[0]).toEqual({ path: 'a.ts', before: texts[0], after: texts[1] });
    expect(second?.edits[0]).toEqual({ path: 'a.ts', before: texts[1], after: texts[2] });
  });

  it('finds what was said, in conversations that are not open too', async () => {
    const world = await agentWorld({
      scripts: { a: async ({ context }) => context.say(line('Earl Grey steeps\nfor four minutes.')) },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'How long for Earl Grey?' });
    await world.idle(id);
    await world.close();
    const again = await agentWorld({ folder: world.folder, data: world.data, scripts: { a: say } });
    const hits = await again.service.find('earl grey');
    expect(hits.map((h) => h.line.slice(h.from, h.to))).toEqual(['Earl Grey', 'Earl Grey']);
    expect(hits[0]?.line).toBe('Earl Grey steeps for four minutes.');
    expect(await again.service.find('x')).toEqual([]);
  });

  it('removes a conversation for good', async () => {
    const world = await agentWorld({ scripts: { a: say } });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Hi' });
    await world.idle(id);
    await world.service.end(id);
    await world.close();
    expect(world.data.paths().filter((p) => p.includes(id))).toEqual([]);
    await expect(world.service.transcript(id)).rejects.toThrow();
  });

  it('is still readable after its agent was disconnected', async () => {
    const world = await agentWorld({ scripts: { a: say } });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Hi' });
    await world.idle(id);
    await world.service.disconnect('a');
    expect(of(await world.service.transcript(id), 'agent')[0]?.text).toBe('Hello');
  });
});

describe('stopping', () => {
  it('stops an agent that listens', async () => {
    const world = await agentWorld({
      scripts: {
        a: async ({ stopped }) => {
          while (!stopped()) await sleep(5);
        },
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Go' });
    await world.service.stop(id);
    expect((await world.service.sessions())[0]?.status).toBe('ready');
    expect(of(await world.service.transcript(id), 'turn-end')[0]?.reason).toBe('stopped');
  });

  it('closes one that does not, and nothing it does afterwards counts', async () => {
    const world = await agentWorld({
      files: { 'a.ts': 'safe' },
      scripts: {
        a: async ({ context }) => {
          if (world.started.a !== 1) return;
          context.say({
            id: 'run',
            at: '',
            type: 'tool',
            kind: 'run',
            title: 'sleep',
            status: 'running',
            places: [],
            edits: [],
          });
          await sleep(4300);
          context.say(line('I never listen'));
          await context.writeFile('a.ts', 'overwritten').catch(() => {});
        },
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Go' });
    await sleep(20);
    await world.service.stop(id);
    const items = await world.service.transcript(id);
    expect(of(items, 'tool')[0]?.status).toBe('failed');
    expect(of(items, 'turn-end')[0]?.reason).toBe('stopped');
    await sleep(400);
    expect(await world.text('a.ts')).toBe('safe');
    expect(of(await world.service.transcript(id), 'agent')).toEqual([]);
    await world.service.send(id, { text: 'Again' });
    await world.idle(id);
    expect(world.started.a).toBe(2);
  }, 12_000);

  it('holds back waiting messages after a stop, until the person says so', async () => {
    const heard: string[] = [];
    const world = await agentWorld({
      scripts: {
        a: async ({ input, stopped, count }) => {
          heard.push(input.text);
          while (count === 0 && !stopped()) await sleep(5);
        },
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'One' });
    await world.service.send(id, { text: 'Two' });
    await world.service.stop(id);
    await sleep(30);
    expect(heard).toEqual(['One']);
    expect((await world.service.sessions())[0]?.queue).toHaveLength(1);
    await world.service.sendQueued(id);
    await world.idle(id);
    expect(heard).toEqual(['One', 'Two']);
  });

  it('ends every turn before the project closes', async () => {
    const world = await agentWorld({
      files: { 'a.ts': '1' },
      scripts: {
        a: async ({ context, stopped }) => {
          await context.writeFile('a.ts', '2');
          while (!stopped()) await sleep(5);
        },
      },
    });
    const { project } = world;
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Go' });
    await until(async () => (await world.text('a.ts')) === '2');
    await world.close();
    const { moments } = await project.history.list({});
    expect(moments[0]?.files.map((f) => f.path)).toEqual(['a.ts']);
  });
});

describe('asking', () => {
  const ask =
    (input: Partial<AskInput>, answers: string[]): Script =>
    async ({ context }) => {
      answers.push(await context.ask({ title: 'Run it', risk: 'low', options, ...input }));
    };
  const pending = async (world: Awaited<ReturnType<typeof agentWorld>>, id: string) => {
    let found: Extract<ChatItem, { type: 'ask' }> | undefined;
    await until(async () => {
      found = of(await world.service.transcript(id), 'ask').find((a) => !a.answer);
      return Boolean(found);
    }, 'a question');
    if (!found) throw new Error('no question');
    return found;
  };

  it('lets harmless things through and asks about commands', async () => {
    const answers: string[] = [];
    const world = await agentWorld({
      scripts: {
        a: ask({ about: { kind: 'edit', paths: ['a.ts'] } }, answers),
        b: ask({ about: { kind: 'run', command: 'npm test' } }, answers),
      },
    });
    const a = await world.service.start({ agentId: 'a' });
    await world.service.send(a.id, { text: 'Go' });
    await world.idle(a.id);
    expect(answers).toEqual(['yes']);

    const b = await world.service.start({ agentId: 'b' });
    await world.service.send(b.id, { text: 'Go' });
    const question = await pending(world, b.id);
    expect(question.always).toBe('Run npm test');
    expect((await world.service.sessions()).find((s) => s.id === b.id)?.status).toBe('asking');
    await world.service.answer(b.id, question.id, 'no');
    await world.idle(b.id);
    expect(answers).toEqual(['yes', 'no']);
  });

  it('remembers "always" for exactly that, for that agent, and can take it back', async () => {
    const answers: string[] = [];
    let command = 'npm test';
    const script: Script = async ({ context }) => {
      answers.push(
        await context.ask({ title: 'Run it', risk: 'high', options, about: { kind: 'run', command } }),
      );
    };
    const world = await agentWorld({ scripts: { a: script, b: script } });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: '1' });
    await world.service.answer(id, (await pending(world, id)).id, 'always');
    await world.idle(id);
    await world.service.send(id, { text: '2' });
    await world.idle(id);
    // The agent only ever hears a plain yes, so it can't remember more than Blueprint does.
    expect(answers).toEqual(['yes', 'yes']);
    command = 'npm test && del *';
    await world.service.send(id, { text: '3' });
    await world.service.answer(id, (await pending(world, id)).id, 'no');
    await world.idle(id);
    command = 'npm test';
    const other = await world.service.start({ agentId: 'b' });
    await world.service.send(other.id, { text: '4' });
    await world.service.answer(other.id, (await pending(world, other.id)).id, 'no');
    await world.idle(other.id);

    const [allowed] = await world.service.allowances();
    expect(allowed).toMatchObject({ agentId: 'a', label: 'Run npm test' });
    await world.service.takeBack(allowed?.id ?? '');
    await world.service.send(id, { text: '5' });
    await world.service.answer(id, (await pending(world, id)).id, 'no');
    await world.idle(id);
    expect(answers).toEqual(['yes', 'yes', 'no', 'no', 'no']);
  });

  it('still asks about leaving the project when told to ask nothing', async () => {
    const answers: string[] = [];
    const world = await agentWorld({
      settings: (s) => {
        s.agents.ask = 'nothing';
      },
      scripts: {
        a: ask({ risk: 'high', about: { kind: 'run', command: 'npm run build' } }, answers),
        b: ask({ about: { kind: 'edit', paths: ['../elsewhere/x.ts'] } }, answers),
      },
    });
    const a = await world.service.start({ agentId: 'a' });
    await world.service.send(a.id, { text: 'Go' });
    await world.idle(a.id);
    expect(answers).toEqual(['yes']);
    const b = await world.service.start({ agentId: 'b' });
    await world.service.send(b.id, { text: 'Go' });
    expect(await pending(world, b.id)).toMatchObject({ outside: true, risk: 'high' });
    await world.service.stop(b.id);
  });

  it('always shows a real question, and a stop answers it with no', async () => {
    const answers: string[] = [];
    const world = await agentWorld({
      settings: (s) => {
        s.agents.ask = 'nothing';
      },
      scripts: {
        a: ask(
          {
            title: 'Which cup?',
            options: [
              { id: 'small', label: 'Small', meaning: 'allow' },
              { id: 'large', label: 'Large', meaning: 'allow' },
              { id: 'skip', label: 'Skip it', meaning: 'deny' },
            ],
          },
          answers,
        ),
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Go' });
    const question = await pending(world, id);
    expect(question.always).toBeUndefined();
    await world.service.stop(id);
    expect(answers).toEqual(['skip']);
    const [settled] = of(await world.service.transcript(id), 'ask');
    expect(settled).toMatchObject({ answer: 'skip', dropped: true });
  });
});

describe('what a program says about itself', () => {
  it('keeps running after a problem it told about, so it still knows the conversation', async () => {
    const world = await agentWorld({
      scripts: {
        a: async ({ count }) => (count === 0 ? { reason: 'failed', message: 'No network.' } : undefined),
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Go' });
    expect((await world.idle(id)).status).toBe('failed');
    await world.service.retry(id);
    await until(async () => (await world.service.sessions())[0]?.status === 'ready');
    expect(world.started.a).toBe(1);
  });
  it('tells what to do when a turn fails, and keeps that with the conversation', async () => {
    const world = await agentWorld({
      scripts: {
        a: async () => {
          throw new AppError('sign-in', "It isn't signed in.", 'Sign in first.');
        },
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Go' });
    const problem = { message: "It isn't signed in.", hint: 'Sign in first.', fix: 'sign-in' };
    expect((await world.idle(id)).problem).toEqual(problem);
    expect((await world.service.transcript(id)).at(-1)).toMatchObject({ reason: 'failed', ...problem });
  });
  it('shows the model and mode it really uses, and follows when it changes its mode by itself', async () => {
    const world = await agentWorld({
      scripts: { a: async ({ context }) => context.uses?.({ mode: 'build' }) },
      session: () => ({ modes: ['build', 'plan'].map((m) => ({ id: m, name: m })), setMode: async () => {} }),
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await until(async () => (await world.service.sessions())[0]?.status === 'ready');
    world.contexts[0]?.uses?.({ model: 'big', mode: 'build' });
    const now = async () => (await world.service.sessions())[0];
    expect(await now()).toMatchObject({ uses: { model: 'big', mode: 'build' } });
    expect((await now())?.model).toBeUndefined();
    await world.service.setMode(id, 'plan');
    // The plan is approved during this turn, and the program goes on building.
    await world.service.send(id, { text: 'Go' });
    await world.idle(id);
    expect((await now())?.mode).toBe('build');
  });
});

describe('programs that write by themselves', () => {
  it('credits the one that did it when two were about to change the same file', async () => {
    const step = { id: 't', at: '', type: 'tool' as const, kind: 'edit' as const, title: 'Edit' };
    const edits = [{ path: 'a.txt', before: 'old', after: 'new' }];
    const both = { places: [{ path: 'a.txt' }], edits };
    let second = false;
    const world = await agentWorld({
      files: { 'a.txt': 'old' },
      scripts: {
        a: async ({ context }) => {
          context.say({ ...step, ...both, status: 'running' });
          await until(() => second);
          await world.folder.write('a.txt', new TextEncoder().encode('new'));
          // The folder watcher is quicker than the program.
          await world.project.noticed([{ path: 'a.txt', type: 'changed', kind: 'file' }]);
          await sleep(30);
          context.say({ ...step, ...both, status: 'done' });
        },
        b: async ({ context }) => {
          context.say({ ...step, ...both, status: 'running' });
          second = true;
          await sleep(120);
          context.say({ ...step, ...both, status: 'failed' });
        },
      },
    });
    const [a, b] = await Promise.all(['a', 'b'].map((id) => world.service.start({ agentId: id })));
    await Promise.all([a, b].map((s) => world.service.send(s!.id, { text: 'Go' })));
    await Promise.all([a, b].map((s) => world.idle(s!.id)));
    // Nobody hears about it a second time either.
    const heard: string[] = [];
    world.emitter.on('files:changed', (changes) => heard.push(...changes.map((c) => c.path)));
    await sleep(600);
    expect(heard).toEqual([]);
    const { moments } = await world.project.history.list({});
    expect(moments.filter((m) => m.kind === 'agent-turn').map((m) => m.sessionId)).toEqual([a?.id]);
  });

  it('has the last change in the turn it belongs to, also when nothing is said after it', async () => {
    const world = await agentWorld({
      files: { 'a.txt': 'old' },
      scripts: {
        a: async ({ context }) => {
          const base = { id: 't', at: '', type: 'tool' as const, kind: 'edit' as const, title: 'Edit' };
          const step = { ...base, places: [{ path: 'a.txt' }] };
          const edits = [{ path: 'a.txt', before: 'old', after: 'new' }];
          context.say({ ...step, status: 'running', edits });
          await world.folder.write('a.txt', new TextEncoder().encode('new'));
          context.say({ ...step, status: 'done', edits });
        },
      },
    });
    // A real disk takes a moment to answer.
    const stat = world.folder.stat.bind(world.folder);
    world.folder.stat = async (path) => {
      await sleep(15);
      return stat(path);
    };
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Make it new' });
    await world.idle(id);
    const end = of(await world.service.transcript(id), 'turn-end').at(-1);
    const { moments } = await world.project.history.list({});
    expect(moments[0]).toMatchObject({ id: end?.momentId, title: 'Make it new' });
    expect(moments.filter((m) => m.kind === 'agent-turn')).toHaveLength(1);
  });

  it('credits a change to the agent whose step it was, even with two at work', async () => {
    const write =
      (path: string): Script =>
      async ({ context }) => {
        const base = { id: path, at: '', type: 'tool' as const, kind: 'edit' as const, title: 'Edit' };
        const edits = [{ path, before: null, after: 'new' }];
        context.say({ ...base, status: 'running', places: [{ path }], edits });
        await world.folder.write(path, new TextEncoder().encode('new'));
        context.say({ ...base, status: 'done', places: [{ path }], edits });
        await sleep(30);
      };
    const world = await agentWorld({ scripts: { a: write('a.txt'), b: write('b.txt') } });
    const [a, b] = await Promise.all(['a', 'b'].map((id) => world.service.start({ agentId: id })));
    await Promise.all([a, b].map((s) => world.service.send(s!.id, { text: 'Go' })));
    await Promise.all([a, b].map((s) => world.idle(s!.id)));
    const { moments } = await world.project.history.list({});
    const made = moments.filter((m) => m.kind === 'agent-turn');
    expect(made.map((m) => [m.sessionId, m.files.map((f) => f.path)]).sort()).toEqual(
      [
        [a?.id, ['a.txt']],
        [b?.id, ['b.txt']],
      ].sort(),
    );
  });

  it('credits what a command did to the agent that ran it, while another one works too', async () => {
    const base = { id: 'run', at: '', type: 'tool' as const, kind: 'run' as const, title: 'Run it' };
    const run: Script = async ({ context }) => {
      context.say({ ...base, status: 'running', places: [], edits: [] });
      await world.folder.write('made.txt', new TextEncoder().encode('by the command'));
      context.say({ ...base, status: 'done', places: [], edits: [] });
      // The folder watcher is always a little late, and nothing more was said in this turn.
      setTimeout(() => void world.project.noticed([{ path: 'made.txt', type: 'added', kind: 'file' }]), 60);
    };
    const world = await agentWorld({
      scripts: { a: run, b: async () => sleep(500) },
      root: '/somewhere',
    });
    const [a, b] = await Promise.all(['a', 'b'].map((id) => world.service.start({ agentId: id })));
    await Promise.all([a, b].map((s) => world.service.send(s!.id, { text: 'Go' })));
    await Promise.all([a, b].map((s) => world.idle(s!.id)));
    const { moments } = await world.project.history.list({});
    expect(moments[0]).toMatchObject({ kind: 'agent-turn', sessionId: a?.id, files: [{ path: 'made.txt' }] });
  });

  it('starts again with a new key, and not in the middle of a turn', async () => {
    const world = await agentWorld({ scripts: { a: say } });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'One' });
    await world.idle(id);
    await world.service.update('a', { key: 'new' });
    await world.service.send(id, { text: 'Two' });
    await world.idle(id);
    expect(world.started.a).toBe(2);
    await world.service.update('a', { name: 'Ada' });
    await world.service.send(id, { text: 'Three' });
    await world.idle(id);
    expect(world.started.a).toBe(2);
  });
});

describe('changing an agent', () => {
  it('keeps to what can change, whatever the window sends', async () => {
    const world = await agentWorld({ scripts: { a: async () => {} } });
    const before = (await world.service.connected()).find((a) => a.id === 'a');
    const sent = { name: 'Ada', model: undefined, kind: 'custom', profileFolder: 'C:\\', hasKey: true };
    const after = await world.service.update('a', sent);
    expect(after).toMatchObject({ name: 'Ada', kind: before?.kind, hasKey: before?.hasKey });
    expect(after.profileFolder).toBe(before?.profileFolder);
    await expect(world.service.update('a', { color: 99 })).rejects.toMatchObject({ code: 'bad-call' });
  });
  it('never sends a saved key to another address', async () => {
    const world = await agentWorld({ scripts: { a: async () => {} } });
    const first = { address: 'https://good.example/v1', key: 'secret-key' };
    await world.service.update('a', first);
    const moved = world.service.update('a', { address: 'https://bad.example/v1' });
    await expect(moved).rejects.toMatchObject({ code: 'key-is-for-another' });
    expect((await world.service.connected())[0]?.address).toBe(first.address);
    await world.service.update('a', { name: 'Same place', address: 'https://good.example/api/v2' });
    await world.service.update('a', { address: 'https://bad.example/v1', key: 'its-own' });
    expect((await world.service.connected())[0]?.address).toBe('https://bad.example/v1');
  });
});

describe('writing', () => {
  it('keeps a change the person made after the agent read the file', async () => {
    const lines = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const world = await agentWorld({
      files: { 'x.txt': `${lines.join('\n')}\n` },
      scripts: {
        a: async ({ context }) => {
          const text = new TextDecoder().decode((await context.folder.read('x.txt')) ?? undefined);
          await world.folder.write('x.txt', new TextEncoder().encode(text.replace('a\n', 'A by hand\n')));
          await context.writeFile('x.txt', text.replace('g\n', 'G by agent\n'));
        },
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Go' });
    await world.idle(id);
    expect(await world.text('x.txt')).toBe('A by hand\nb\nc\nd\ne\nf\nG by agent\n');
  });

  it('keeps what the person saved in the very moment the agent wrote', async () => {
    const world = await agentWorld({
      files: { 'x.txt': 'a\nb\nc\nd\ne\n' },
      scripts: {
        a: async ({ context }) => {
          await context.folder.read('x.txt');
          const write = world.folder.write.bind(world.folder);
          world.folder.write = async (path, bytes, over) => {
            world.folder.write = write;
            await write(path, new TextEncoder().encode('a by hand\nb\nc\nd\ne\n'));
            await write(path, bytes, over);
          };
          await context.writeFile('x.txt', 'a\nb\nc\nd\ne by agent\n');
        },
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Go' });
    await world.idle(id);
    expect(await world.text('x.txt')).toBe('a by hand\nb\nc\nd\ne by agent\n');
  });

  it('leaves what someone does to the file right after to them', async () => {
    const world = await agentWorld({
      files: { 'x.txt': 'one\n' },
      scripts: {
        a: async ({ context }) => {
          await context.writeFile('x.txt', 'by agent\n');
          await world.folder.write('x.txt', new TextEncoder().encode('by agent\nby hand\n'));
          await world.project.noticed([{ path: 'x.txt', type: 'changed', kind: 'file' }]);
          await sleep(700);
        },
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Go' });
    await world.idle(id);
    const { moments } = await world.project.history.list({});
    expect(moments.map((m) => [m.kind, m.files.map((f) => f.plus)])).toEqual([
      ['outside', [1]],
      ['agent-turn', [1]],
      ['start', []],
    ]);
    expect(moments[0]?.actor).toEqual({ kind: 'outside', while: [{ agentId: 'a', name: 'a' }] });
  });

  it('puts what was there on the timeline before writing over it, even when nobody noticed it yet', async () => {
    const world = await agentWorld({
      files: { 'x.txt': 'one\n', 'y.txt': 'one\n' },
      scripts: {
        a: async ({ context }) => {
          await world.folder.write('x.txt', new TextEncoder().encode('written elsewhere\n'));
          await world.folder.write('y.txt', new TextEncoder().encode('this one too\n'));
          await context.writeFile('x.txt', 'by agent\n');
          await context.removeFile('y.txt');
        },
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Go' });
    await world.idle(id);
    const { history } = world.project;
    const { moments } = await history.list({ filter: { actor: 'outside' } });
    const found = await Promise.all(
      moments.flatMap((m) => m.files.map((f) => history.fileAt(m.id, f.path, 'after'))),
    );
    expect(found.map((f) => f.text).sort()).toEqual(['this one too\n', 'written elsewhere\n']);
  });

  it('puts a file in the Recycle Bin when the timeline has no copy of it, or leaves it alone', async () => {
    const problems: string[] = [];
    const world = await agentWorld({
      files: { '.gitignore': '.env*\n', '.env': 'KEY=1\n', '.env.local': 'KEY=2\n', 'x.txt': 'one\n' },
      scripts: {
        a: async ({ context }) => {
          for (const path of ['x.txt', '.env', '.env.local']) {
            await context.removeFile(path).catch((e: Error) => problems.push(e.message));
          }
        },
      },
    });
    const bin: string[] = [];
    vi.spyOn(world.project, 'trash').mockImplementation(async ([path = '']) => {
      if (path === '.env.local') throw new Error('No Recycle Bin on this drive.');
      bin.push(path);
      await world.folder.remove(path);
    });
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Go' });
    await world.idle(id);
    expect(bin).toEqual(['.env']);
    expect(world.folder.paths()).toEqual(['.env.local', '.gitignore']);
    expect(problems).toHaveLength(1);
  });

  it('refuses to write over a clash, and the agent can read again', async () => {
    const problems: string[] = [];
    const world = await agentWorld({
      files: { 'x.txt': 'one\n' },
      scripts: {
        a: async ({ context }) => {
          await context.folder.read('x.txt');
          await world.folder.write('x.txt', new TextEncoder().encode('by hand\n'));
          await context.writeFile('x.txt', 'by agent\n').catch((e: Error) => problems.push(e.message));
          await context.folder.read('x.txt');
          await context.writeFile('x.txt', 'by hand\nby agent\n');
        },
      },
    });
    const { id } = await world.service.start({ agentId: 'a' });
    await world.service.send(id, { text: 'Go' });
    await world.idle(id);
    expect(problems[0]).toContain('x.txt');
    expect(await world.text('x.txt')).toBe('by hand\nby agent\n');
  });
});
