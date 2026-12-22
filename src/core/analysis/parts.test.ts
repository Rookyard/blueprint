import { describe, expect, it } from 'vitest';
import type { Part } from '../../shared';
import { readProject } from './testing';

const say = (parts: Part[], depth = 0): string[] =>
  parts.flatMap((part) => [
    `${'  '.repeat(depth)}${part.kind}: ${part.label}`,
    ...say(part.children, depth + 1),
  ]);
const partsOf = async (text: string, name: string, path = 'a.tsx') =>
  readProject({ [path]: text }).service.parts(`${path}#${name}`);
const labels = async (text: string, name: string, path?: string) => say(await partsOf(text, name, path));

describe('taking things apart', () => {
  it('names the parts of a component', async () => {
    const text = `
      export function Shop({ teas, onPick }: Props) {
        const [chosen, setChosen] = useState<Tea | null>(null);
        const [open, setOpen] = useState(false);
        const box = useRef<HTMLDivElement>(null);

        useEffect(() => {
          if (!open) return;
          const stop = listen(close);
          return () => stop();
        }, [open]);
        useEffect(() => { loadTeas(); }, []);

        const total = useMemo(() => teas.length * 2, [teas]);
        function close() { setOpen(false); }
        const handleKeyDown = useCallback((event) => { setOpen(!open); }, [open]);

        if (teas.length === 0) return <p>No teas left.</p>;
        return (
          <section>
            <h2>Teas</h2>
            <ul>{teas.map((tea) => <Tin key={tea.id} tea={tea} />)}</ul>
            {chosen && <Details tea={chosen} />}
            {open ? <Menu /> : null}
            <input type="checkbox" aria-label="Strong ones only" />
            <button onClick={close}>Close</button>
          </section>
        );
      }
      function Tin() { return <li />; }
      function Details() { return <div />; }
      function Menu() { return <div />; }
      function loadTeas() {}
      function listen(fn) { return fn; }
    `;
    expect(await labels(text, 'Shop')).toEqual([
      'input: Take teas and onPick',
      'state: Remember chosen, open and box',
      '  state: Remember chosen',
      '  state: Remember open',
      '  state: Remember box',
      'effect: When open changes, listen',
      "  check: Stop if it isn't open",
      '  step: Listen',
      '  output: Afterwards, stop',
      'effect: Once at the start, load the teas',
      '  step: Load the teas',
      'step: Work out total',
      '  output: Work out the result from the number of teas',
      'handler: Close',
      '  step: Set open to false',
      'handler: On key down',
      '  step: Switch open on or off',
      'check: Show "No teas left." if there are no teas',
      'markup: Show a heading "Teas", a tin for each tea, the details and 3 more',
      '  markup: Show a heading "Teas"',
      '  loop: For each tea, show the tin',
      '  choice: If something is chosen, show the details',
      '  choice: If it is open, show the menu',
      '  markup: Show a checkbox "Strong ones only"',
      '  markup: Show a button "Close"',
    ]);
  });
  it('says what conditions mean', async () => {
    const check = async (condition: string) => {
      const [first] = await labels(`function a() { if (${condition}) return; go(); }`, 'a');
      return first?.replace('check: Stop if ', '');
    };
    expect(await check('brews.length === 0')).toBe('there are no brews');
    expect(await check('!cart.items.length')).toBe('there are no cart items');
    expect(await check('rows.length > 0')).toBe('there are rows');
    expect(await check('text.length < 3')).toBe('the number of text is less than 3');
    expect(await check('!user')).toBe("there's no user");
    expect(await check('user')).toBe("there's a user");
    expect(await check('!running')).toBe("it isn't running");
    expect(await check('timer.running && !timer.done')).toBe("timer is running and timer isn't done");
    expect(await check('!(a.done && b.done)')).toBe("a isn't done or b isn't done");
    expect(await check('isOpen')).toBe('it is open');
    expect(await check('!hasItems')).toBe('it has no items');
    expect(await check('!canEdit(note)')).toBe("note can't edit");
    expect(await check('isEmpty(cart)')).toBe('cart is empty');
    expect(await check('cup <= 1')).toBe('cup is 1 or less');
    expect(await check('0 < cups')).toBe('cups is more than 0');
    expect(await check("typeof value !== 'string'")).toBe("value isn't a string");
    expect(await check('raw == null')).toBe('raw is missing');
    expect(await check('raw !== undefined')).toBe('raw is there');
    expect(await check("mode === 'dark'")).toBe('mode is "dark"');
    expect(await check("'id' in value")).toBe('value has "id"');
    expect(await check('error instanceof AppError')).toBe('error is an AppError');
    expect(await check('names.includes(name)')).toBe('names has name');
    expect(await check('Array.isArray(rows)')).toBe('rows is a list');
    expect(await check('done === true')).toBe('it is done');
  });
  it('names loops, choices, errors and answers', async () => {
    const text = `
      async function sync(rows, options) {
        // Nothing to do without a network.
        if (!navigator.onLine) return null;
        const seen = new Set();
        const failed = [];
        for (const row of rows) {
          if (seen.has(row.id)) continue;
          seen.add(row.id);
          await saveRow(row);
        }
        for (let i = 0; i < rows.length; i++) check(rows[i]);
        while (queue.length > 0) queue.pop();
        try {
          const response = await fetch(options.url);
          cache = response;
        } catch (error) {
          console.error(error);
          throw new Error('Could not sync');
        } finally {
          close();
        }
        switch (options.mode) {
          case 'a':
          case 'b': start(); break;
          default: stopAll();
        }
        if (failed.length) { report(failed); } else if (options.quiet) { return []; } else { done(); }
        return { rows, failed };
      }
    `;
    expect(await labels(text, 'sync')).toEqual([
      'input: Take rows and options',
      'check: Nothing to do without a network',
      'step: Work out seen and failed',
      '  step: Make seen',
      '  step: Start with no failed',
      'loop: For each row',
      '  check: Skip if seen has row ID',
      '  step: Add row ID to seen',
      '  step: Save the row',
      'loop: Go through rows one by one',
      '  step: Check one of rows',
      "loop: Repeat while queue isn't empty",
      '  step: Pop the queue',
      'step: Fetch URL and set cache to response',
      '  step: Fetch URL',
      '  step: Set cache to response',
      'error: If that fails, log an error',
      '  step: Log an error',
      '  error: Stop with an error: Could not sync',
      'step: Either way, close',
      'choice: Choose by mode',
      '  choice: When it\'s "a" or "b": start',
      '  choice: Otherwise: stop all',
      'choice: Choose between 3 ways',
      "  choice: If failed isn't empty, report the failed",
      '  choice: If options is quiet, give back an empty list',
      '  choice: Otherwise, run done',
      'output: Give back rows and failed',
    ]);
  });
  it('keeps long functions to a handful of parts', async () => {
    const lines = Array.from(
      { length: 60 },
      (_, i) => `${i % 6 === 0 ? '\n' : ''}  const v${i} = compute${i}(${i});\n  save${i}(v${i});`,
    );
    const parts = await partsOf(`function long() {\n${lines.join('\n')}\n}`, 'long');
    expect(parts.length).toBeGreaterThanOrEqual(3);
    expect(parts.length).toBeLessThanOrEqual(12);
    expect(parts[0]?.range.start.line).toBe(3);
    expect(parts.at(-1)?.range.end.line).toBeGreaterThan(125);
  });
  it('uses the comments people wrote', async () => {
    const text = `function a(rows) {
      // Oldest first, so the log reads from top to bottom.
      rows.sort(byAge);
      // eslint-disable-next-line
      go();

      // const old = 1;
      stop();
    }`;
    expect(await labels(text, 'a')).toEqual([
      'input: Take rows',
      'step: Oldest first, so the log reads from top to bottom',
      'step: Go',
      'step: Stop',
    ]);
  });
  it('lists classes, types, objects and files', async () => {
    const text = `
      import { x } from './x';
      export class Cart {
        /** What's in it. */
        items = [];
        limit = 3;
        constructor() {}
        addItem(item) { this.items.push(item); }
        isFull() { return this.items.length >= this.limit; }
      }
      interface Tea { name: string; /** In Celsius. */ heat: number }
      export const api = { base: '/api', get() {}, load: async () => {} };
      start();
    `;
    expect(await labels(text, 'Cart')).toEqual([
      "state: What's in it",
      'state: Remember limit',
      'member: Set it up',
      'member: Add the item',
      'member: Is it full?',
    ]);
    expect(await labels(text, 'Cart.isFull')).toEqual([
      'output: Say if the number of items is at least limit',
    ]);
    expect(await labels(text, 'Tea')).toEqual(['member: Name', 'member: In Celsius']);
    expect(await labels(text, 'api')).toEqual(['member: Base', 'member: Get', 'member: Load']);
    const { service } = readProject({ 'a.tsx': text });
    expect(say(await service.parts('a.tsx'))).toEqual([
      'member: Cart',
      'member: Tea',
      'state: API',
      'step: Start',
    ]);
  });
  it('connects parts to boxes', async () => {
    const parts = await partsOf(
      `function save() {}
       function load() { return 1; }
       function all() {
         const x = load();
         function inner() { save(); }
         inner();
       }`,
      'all',
    );
    expect(parts.map((p) => [p.label, p.uses])).toEqual([
      ['Load', ['a.tsx#load']],
      ['Helper: inner', ['a.tsx#all.inner', 'a.tsx#save']],
      ['Run inner', ['a.tsx#all.inner']],
    ]);
    const ids = parts.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('reads Python the same way', async () => {
    const text = `
class Shop:
    rate = 2
    def __init__(self): pass
    def restock(self, rows, limit=3):
        """Fills the shelves."""
        if not rows:
            raise ValueError("Nothing to add")
        for row in rows:
            if row.name in self.names: continue
            self.items.append(row)
        # Newest on top.
        self.items.sort()
        with open(self.path) as file:
            data = json.load(file)
        total = sum(r.cost for r in rows)
        try:
            self.save()
        except OSError:
            return False
        return [r.name for r in rows if r.cost > 3]
`;
    expect(await labels(text, 'Shop', 'a.py')).toEqual([
      'state: Remember rate',
      'member: Set it up',
      'member: Fills the shelves',
    ]);
    expect(await labels(text, 'Shop.restock', 'a.py')).toEqual([
      'input: Take rows and limit',
      'error: Stop with an error if there are no rows',
      '  error: Stop with an error: Nothing to add',
      'loop: For each row',
      '  check: Skip if names has row name',
      '  step: Add row to items',
      'step: Newest on top',
      'step: Open the path',
      '  step: Read the JSON',
      'step: Work out total',
      'step: Save',
      'error: If that fails, say no',
      'output: Give back r name for each r where r cost is more than 3',
    ]);
  });
  it('answers something sensible for anything', async () => {
    const { service } = readProject({ 'a.ts': 'function a(', 'b.py': 'def b(', 'c.css': 'x{}', 'd.ts': '' });
    for (const id of ['a.ts', 'a.ts#a', 'b.py', 'b.py#b', 'c.css', 'd.ts', 'nope.ts#x']) {
      expect(Array.isArray(await service.parts(id))).toBe(true);
    }
  });
  it('says when things happen in Vue, and in a React class', async () => {
    const vue = `<script setup lang="ts">
const open = ref(false);
watchEffect(() => { save(open.value); });
watch(open, () => { load(); });
watch([open, name], () => { load(); });
watch(() => props.id, () => { load(); });
onMounted(() => { load(); });
onUnmounted(() => { save(1); });
watch(() => props.id, load);
function load() {}
function save(x) {}
</script>`;
    const { service } = readProject({ 'Shelf.vue': vue });
    const effects = (await service.parts('Shelf.vue#Shelf')).flatMap((p) => [p, ...p.children]);
    expect([...new Set(effects.filter((p) => p.kind === 'effect').map((p) => p.label))]).toEqual(
      expect.arrayContaining([
        'Whenever something it uses changes, save the open',
        'When open changes, load',
        'When open or name changes, load',
        'When what it looks at changes, load',
        'When it appears, load',
        'When it goes away, save 1',
        'When what it looks at changes, run load',
      ]),
    );
    const react = `class Shelf extends Component {
      componentDidMount() { load(); }
      componentWillUnmount() { stop(); }
      render() { return null; }
    }`;
    expect(await labels(react, 'Shelf')).toEqual([
      'member: When it appears',
      'member: Before it goes away',
      'member: Render',
    ]);
  });
});
