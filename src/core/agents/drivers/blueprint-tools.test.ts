import { describe, expect, it } from 'vitest';
import { emptyGraph } from '../../analysis/service';
import { blueprintTools, describeConnections, projectPathOf, runBlueprintTool } from './blueprint-tools';
import { agentGuide } from './guide';
import { bench } from './testing';

const FILES = {
  'src/cart.ts':
    "import { price } from './price';\nexport class Cart {\n  add() {}\n  total() {\n    return price(1);\n  }\n}\nexport class Bag {\n  add() {}\n}\n",
  'src/price.ts':
    '/** What one thing costs. */\nexport function price(n: number): number {\n  return n;\n}\n',
  'src/look.css': 'a {}',
};
const note = { kind: 'why', title: 'Because', body: 'So.' };

describe('leaving a note', () => {
  it('finds methods by the names agents use, and asks when it could be two', async () => {
    const { context, project } = await bench(FILES);
    const leave = (fn?: string, path = 'src/cart.ts') =>
      runBlueprintTool(context, 'leave_note', { ...note, title: `On ${fn}`, path, function: fn });
    expect((await leave('Cart.total')).failed).toBe(false);
    expect((await leave('total()')).failed).toBe(false);
    expect((await leave('Bag.add')).failed).toBe(false);
    expect((await leave('add')).text).toContain('Say which: Cart.add, Bag.add');
    expect((await leave(undefined, 'src/look.css')).failed).toBe(false);
    expect((await project.notes.list()).map((n) => n.symbolId)).toEqual([
      'src/cart.ts#Cart.total',
      'src/cart.ts#Cart.total',
      'src/cart.ts#Bag.add',
      null,
    ]);
  });

  it('waits for a blueprint that is a moment behind the file', async () => {
    const { context, project } = await bench(FILES);
    const ready = await context.graph();
    const from = Date.now();
    context.graph = async () => (Date.now() - from > 500 ? ready : emptyGraph());
    const answer = await runBlueprintTool(context, 'leave_note', {
      ...note,
      path: 'src/price.ts',
      function: 'price',
    });
    expect(answer.failed).toBe(false);
    expect(await project.notes.list()).toHaveLength(1);
    // But not for something that isn't in the file at all.
    const started = Date.now();
    const missing = await runBlueprintTool(context, 'leave_note', {
      ...note,
      path: 'src/price.ts',
      function: 'cost',
    });
    expect(missing.failed).toBe(true);
    // Waiting for it would take almost three seconds.
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('refuses walls of text and leaves the same note only once', async () => {
    const { context, project } = await bench(FILES);
    const leave = (patch: object) =>
      runBlueprintTool(context, 'leave_note', { ...note, path: 'src/price.ts', function: 'price', ...patch });
    expect((await leave({ title: 'x'.repeat(200) })).failed).toBe(true);
    expect((await leave({ body: 'x'.repeat(5000) })).failed).toBe(true);
    expect((await leave({ title: '' })).failed).toBe(true);
    await leave({});
    expect((await leave({})).text).toContain('already there');
    expect(await project.notes.list()).toHaveLength(1);
  });
});

describe('looking at the blueprint', () => {
  it('says who uses what, in words', async () => {
    const { context } = await bench(FILES);
    const graph = await context.graph();
    const price = describeConnections(graph, 'src/price.ts', 'price');
    expect(price).toContain('What one thing costs.');
    expect(price).toContain('- Cart.total in src/cart.ts, line 5 calls it');
    expect(price).toContain('Uses nothing else in the project.');
    expect(describeConnections(graph, 'src/price.ts')).toContain('Used by these files:\n- src/cart.ts');
    expect(describeConnections(graph, 'src/look.txt')).toContain("isn't in the blueprint");
  });
});

describe('paths from other programs', () => {
  it('understands full paths inside the project and refuses the rest', () => {
    const root = 'C:\\Users\\Sam\\shop\\';
    expect(projectPathOf(root, 'c:/users/sam/shop/src/a.ts')).toBe('src/a.ts');
    expect(projectPathOf('/home/sam/shop', '/home/sam/shop/src/a.ts')).toBe('src/a.ts');
    expect(projectPathOf(null, './src//a.ts')).toBe('src/a.ts');
    for (const bad of [
      'C:\\Users\\Sam\\shop2\\a.ts',
      '/etc/passwd',
      '../a.ts',
      'C:/Users/Sam/shop/../x.ts',
    ]) {
      expect(() => projectPathOf(root, bad)).toThrow();
    }
  });
});

describe('what agents are told', () => {
  it('follows the setting', async () => {
    expect(agentGuide({ notes: 'off' })).toBe('');
    expect(agentGuide({ notes: 'always' })).toContain('leave a note on it');
    expect(agentGuide({ notes: 'when-asked' })).toContain('only when the person asks');
    const { context } = await bench(FILES, { notes: 'off' });
    expect(blueprintTools(context).map((t) => t.name)).toEqual(['whats_connected', 'read_notes']);
  });
});
