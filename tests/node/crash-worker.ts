/**
 * Works on a real project like a person in a hurry and an agent at once, and says out loud what it was
 * told is safe. `crash.test.ts` kills it at any moment and checks that all of that is still there.
 */
import path from 'node:path';
import { readHere } from '../../src/core/analysis/service';
import { Emitter } from '../../src/core/emitter';
import { sha256, toBytes } from '../../src/core/platform';
import { OpenProject } from '../../src/core/project';
import { DiskFolder } from '../../src/main/platform/disk';
import type { Actor } from '../../src/shared';

const [root = '', task = '', seedText = '1'] = process.argv.slice(2);
let seed = Number(seedText);
const next = () => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] as T;
const say = (what: object) => process.stdout.write(`${JSON.stringify(what)}\n`);

const folder = new DiskFolder(path.join(root, 'project'));
const project = new OpenProject(
  {
    id: 'p',
    root: folder.root,
    isSample: false,
    folder,
    data: new DiskFolder(path.join(root, 'data')),
    hide: () => ['.git', 'node_modules'],
    readGraph: readHere(folder),
    trash: async (paths) => {
      for (const p of paths) await folder.remove(p);
    },
  },
  new Emitter(),
);
const FILES = ['a.txt', 'b.txt', 'src/c.txt', 'src/deep/d.txt', 'e.txt'];
const agent: Actor = { kind: 'agent', agentId: 'ada', sessionId: 's1', name: 'Ada' };
const textFor = (who: string, n: number) => `${who} ${n} ${next()}\n`.repeat(1 + Math.floor(next() * 4000));

async function work() {
  await project.start();
  say({ ready: true });
  for (let n = 0; ; n++) {
    const file = pick(FILES);
    const what = next();
    if (what < 0.5) {
      const now = await project.files.read(file).catch(() => null);
      const text = textFor('person', n);
      const { ok } = await project.files.save({ path: file, text, baseHash: now?.hash ?? null });
      if (ok) say({ kept: await sha256(toBytes(text)) });
    } else if (what < 0.7) {
      await project.history.beginTurn({ sessionId: 's1', actor: agent, title: `Turn ${n}` });
      for (let i = 0; i < 3; i++) {
        const text = textFor('agent', n);
        const at = pick(FILES);
        await folder.write(at, toBytes(text));
        await project.changed([{ path: at, type: 'changed', kind: 'file', actor: agent }]);
        say({ kept: await sha256(toBytes(text)) });
      }
      await project.history.endTurn('s1');
    } else if (what < 0.76) {
      await project.files.trash([file]).catch(() => {});
    } else {
      const { moments } = await project.history.list({ limit: 1000 });
      const plan = await project.history.planGoBack({
        momentId: pick(moments).id,
        side: pick(['before', 'after'] as const),
        scope: { kind: 'project' },
      });
      if (plan.files.length > 0) await project.history.goBack(plan.id);
    }
  }
}

/** Reads every version the timeline knows, and goes all the way back and forth again. */
async function check() {
  await project.start();
  await project.files.tidy(60);
  const { moments } = await project.history.list({ limit: 1e6 });
  const inside = project.history as unknown as {
    journal: { needed(): Set<string> };
    contents: { read(key: string): Promise<Uint8Array | null> };
  };
  const readable: string[] = [];
  const damaged: string[] = [];
  for (const key of inside.journal.needed()) {
    ((await inside.contents.read(key)) ? readable : damaged).push(key);
  }
  const now = async () => {
    const all: Record<string, string> = {};
    for (const file of await project.files.all()) {
      all[file] = await sha256((await folder.read(file)) ?? new Uint8Array());
    }
    return all;
  };
  const before = await now();
  const start = moments.at(-1);
  const plan = await project.history.planGoBack({
    momentId: start?.id ?? '',
    side: 'after',
    scope: { kind: 'project' },
  });
  const went = plan.files.length > 0 ? await project.history.goBack(plan.id) : null;
  const first = await now();
  if (went) {
    const back = await project.history.planGoBack({
      momentId: went.id,
      side: 'before',
      scope: { kind: 'project' },
    });
    await project.history.goBack(back.id);
  }
  const after = await now();
  await project.stop();
  say({ readable, damaged, before, first, after, moments: moments.length });
}

await (task === 'work' ? work() : check());
