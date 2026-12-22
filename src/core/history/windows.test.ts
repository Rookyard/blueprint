/** Files on a disk that doesn't care about the case of letters, in every way a name can change there. */
import { describe, expect, test } from 'vitest';
import type { Actor, Moment } from '../../shared';
import { Emitter } from '../emitter';
import { toBytes, toText } from '../platform';
import { MemoryFolder } from '../platform/memory';
import { WindowsFolder } from '../testing/windows-folder';
import { HistoryService } from './service';

const outside: Actor = { kind: 'outside' };

async function open(files: Record<string, string>) {
  const folder = new WindowsFolder('test', files);
  const data = new MemoryFolder('data');
  const start = async () => {
    const history = new HistoryService(folder, data, async () => folder.paths(), new Emitter());
    await history.start();
    return history;
  };
  return { folder, history: await start(), reopen: start };
}
const contents = async (folder: MemoryFolder) =>
  Object.fromEntries(
    await Promise.all(
      folder.paths().map(async (path) => [path, toText((await folder.read(path)) ?? new Uint8Array())]),
    ),
  );
const first = async (history: HistoryService) => (await history.list({})).moments.at(-1) as Moment;
async function goBack(history: HistoryService, momentId: string, side: 'before' | 'after' = 'after') {
  const plan = await history.planGoBack({ momentId, side, scope: { kind: 'project' } });
  return { plan, went: await history.goBack(plan.id) };
}

describe('a new name that only differs in the case of letters', () => {
  test.each([
    ['a file', 'src/cart.ts', 'src/Cart.ts'],
    ['a folder', 'src', 'Src'],
  ])('%s, renamed while the app was closed', async (_what, from, to) => {
    const t = await open({ 'src/cart.ts': 'cart', 'other.ts': 'other' });
    await t.history.stop();
    await t.folder.move(from, to);
    const now = await contents(t.folder);
    const history = await t.reopen();
    const start = await first(history);
    const { went } = await goBack(history, start.id);
    expect(Object.values(await contents(t.folder)).sort()).toEqual(['cart', 'other']);
    expect(await contents(t.folder)).toEqual({ 'src/cart.ts': 'cart', 'other.ts': 'other' });
    await goBack(history, went.id, 'before');
    expect(await contents(t.folder)).toEqual(now);
  });
  test('and new contents at the same time', async () => {
    const t = await open({ 'src/cart.ts': 'cart' });
    await t.history.stop();
    await t.folder.move('src/cart.ts', 'src/Cart.ts');
    await t.folder.write('src/Cart.ts', toBytes('more'));
    const history = await t.reopen();
    const { went } = await goBack(history, (await first(history)).id);
    expect(await contents(t.folder)).toEqual({ 'src/cart.ts': 'cart' });
    await goBack(history, went.id, 'before');
    expect(await contents(t.folder)).toEqual({ 'src/Cart.ts': 'more' });
  });
  test('noticed by the watcher, then gone back past', async () => {
    const t = await open({ 'src/cart.ts': 'cart' });
    await t.folder.move('src/cart.ts', 'src/Cart.ts');
    await t.history.record(['src/cart.ts', 'src/Cart.ts'], outside);
    await goBack(t.history, (await first(t.history)).id);
    expect(await contents(t.folder)).toEqual({ 'src/cart.ts': 'cart' });
  });
  test('noticed only by looking at everything, right before going back', async () => {
    const t = await open({ 'src/cart.ts': 'cart', 'b.ts': '1' });
    await t.folder.move('src/cart.ts', 'src/Cart.ts');
    await t.folder.write('b.ts', toBytes('2'));
    await goBack(t.history, (await first(t.history)).id);
    expect(await contents(t.folder)).toEqual({ 'src/cart.ts': 'cart', 'b.ts': '1' });
  });
});
