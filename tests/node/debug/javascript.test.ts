import { afterEach, describe, expect, it } from 'vitest';
import { closeWorlds, debugWorld, isAlive } from './world';

afterEach(closeWorlds);

const CART = `import { price } from './price.js'; // import
class Tea {
  constructor(name, minutes) { this.name = name; this.minutes = minutes; }
  get label() { return this.name + '!'; }
}
class Cart {
  items = [];
  add(tea) {
    this.items.push(tea); // push
    return this.items.length; // length
  }
  total() {
    let sum = 0;
    for (const tea of this.items) {

      sum += price(tea); // sum
    }
    return sum; // total
  }
}
const cart = new Cart();
for (const [name, minutes] of [['Assam', 4], ['Sencha', 2], ['Mint', 6]]) cart.add(new Tea(name, minutes));
console.log('total', cart.total()); // print
`;
const PRICE = `export function price(tea) {
  const base = tea.minutes * 2; // base
  return base; // back
}
`;
const shop = (more: Record<string, string> = {}) =>
  debugWorld({
    'package.json': '{"name":"shop","type":"module"}',
    'src/cart.js': CART,
    'src/price.js': PRICE,
    ...more,
  });

describe('breakpoints', () => {
  it('stops before the very first line, and tells where it is in the blueprint', async () => {
    const w = await shop();
    await w.stopAt('src/cart.js', 'push');
    const { id } = await w.start({ path: 'src/cart.js', stopAtStart: true });
    expect(await w.paused(id)).toMatchObject({ why: 'start' });
    expect(w.text()).toEqual([]);
    await w.goOn(id);
    const stop = await w.until('the breakpoint', async () => {
      const s = (await w.debug.sessions())[0];
      return s?.paused?.why === 'breakpoint' && s.paused;
    });
    expect(stop.at).toMatchObject({ path: 'src/cart.js', line: 9, symbolId: 'src/cart.js#Cart.add' });
    expect((await w.debug.breakpoints())[0]).toMatchObject({ state: 'set', hits: 1, line: 9 });
    const stack = await w.debug.stack(id);
    expect(stack[0]).toMatchObject({ name: 'add', from: 'project', path: 'src/cart.js', line: 9 });
    await w.debug.removeAllBreakpoints();
    await w.goOn(id);
    expect((await w.ended(id))?.exitCode).toBe(0);
    expect(w.lines.find((l) => l.text === 'total 24')).toMatchObject({
      kind: 'output',
      at: { path: 'src/cart.js', line: w.line('src/cart.js', 'print') },
    });
    expect(w.text().join('\n')).not.toMatch(/ws:|Debugger|inspector/);
  });

  it('moves to the next line that runs and says so', async () => {
    const w = await shop();
    const point = await w.debug.setBreakpoint({ path: 'src/cart.js', line: 15 });
    const { id } = await w.start({ path: 'src/cart.js' });
    expect((await w.paused(id)).at?.line).toBe(16);
    const [moved] = await w.debug.breakpoints();
    expect(moved).toMatchObject({ id: point.id, line: 16, state: 'set' });
    expect(moved?.why).toMatch(/line 15/);
  });

  it('knows conditions, counts and messages, and says what is wrong with one', async () => {
    const w = await shop({
      'loop.js': `const cart = { total: 0 };
for (let i = 1; i <= 2000; i++) {
  cart.total += i; // sum
  i.toString(); // text
  Math.sqrt(i); // root
  Math.abs(i); // wrong
}
`,
    });
    await w.stopAt('loop.js', 'sum', { when: 'i === 1500' });
    await w.stopAt('loop.js', 'text', { log: 'at {i}: {cart} {{}}', when: 'i % 1000 === 0' });
    await w.stopAt('loop.js', 'root', { after: 1999 });
    await w.stopAt('loop.js', 'wrong', { when: 'i ===' });
    const { id } = await w.start({ path: 'loop.js' });
    expect((await w.paused(id)).at?.line).toBe(3);
    expect((await w.values(id)).i?.value).toBe('1500');
    await w.goOn(id);
    await w.until('the count', async () => (await w.debug.sessions())[0]?.paused?.at?.line === 5);
    expect((await w.values(id)).i?.value).toBe('1999');
    const points = await w.debug.breakpoints();
    expect(points[2]?.hits).toBe(1999);
    expect(points[3]).toMatchObject({ state: 'never', why: expect.stringContaining('i ===') });
    await w.debug.removeAllBreakpoints();
    await w.goOn(id);
    await w.ended(id);
    expect(w.lines.filter((l) => l.kind === 'log').map((l) => l.text)).toEqual([
      'at 1000: { total: 500500 } {}',
    ]);
  });

  it('come back with the project, and are not in it', async () => {
    const w = await shop();
    await w.stopAt('src/cart.js', 'push', { when: 'tea.minutes > 5', after: 1 });
    await w.stopAt('src/cart.js', 'total');
    await w.debug.stopOnErrors('all');
    const [first] = await w.debug.breakpoints();
    await w.debug.moveBreakpoints('src/cart.js', [{ id: first?.id as string, line: 12 }]);
    await w.reopen();
    expect(await w.debug.breakpoints()).toMatchObject([
      { line: 12, when: 'tea.minutes > 5', on: true },
      { line: 18 },
    ]);
    expect(await w.debug.stopOnErrors()).toBe('all');
  });

  it('can be added and taken away while it runs, and are not stopped at when they are off', async () => {
    const w = await shop({
      'tick.js': `let n = 0;
setInterval(() => {
  n++; // tick
  globalThis.last = n; // last
}, 5);
`,
    });
    const { id } = await w.start({ path: 'tick.js' });
    await w.until('it to run', async () => (await w.debug.sessions())[0]?.threads.length);
    const point = await w.stopAt('tick.js', 'tick');
    expect((await w.paused(id)).breakpointId).toBe(point.id);
    await w.debug.setBreakpoint({ ...point, on: false });
    await w.debug.runTo(id, 'tick.js', w.line('tick.js', 'last'));
    expect(await w.paused(id)).toMatchObject({ why: 'step', at: { line: 4 } });
    await w.goOn(id);
    await w.until('it to go on', async () => (await w.debug.sessions())[0]?.state === 'running');
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect((await w.debug.sessions())[0]?.state).toBe('running');
    await w.debug.pause(id);
    expect((await w.paused(id)).why).toBe('pause');
    await w.debug.stop(id);
    expect((await w.ended(id))?.exitCode).toBe(null);
  });
});

describe('moving', () => {
  it('follows keys that are quicker than the program', async () => {
    const w = await debugWorld({
      'long.js': `debugger;\nlet n = 0;\n${'n++;\n'.repeat(30)}console.log(n);\n`,
    });
    const { id } = await w.start({ path: 'long.js' });
    await w.paused(id);
    await Promise.all(Array.from({ length: 20 }, () => w.debug.step(id, 'over')));
    expect((await w.paused(id)).at?.line).toBe(21);
    // And "go on" behind a step goes on, to the end.
    await Promise.all([w.debug.step(id, 'over'), w.debug.goOn(id)]);
    expect((await w.ended(id))?.exitCode).toBe(0);
    expect(w.text()).toEqual(['30']);
  });

  it('tells one time around a loop from the next', async () => {
    const w = await shop();
    await w.stopAt('src/cart.js', 'sum');
    const { id } = await w.start({ path: 'src/cart.js' });
    const first = await w.paused(id);
    await w.goOn(id);
    const second = await w.paused(id);
    expect(second.at).toEqual(first.at);
    // The screen reads everything again when a stop is another one, and here nothing else says so.
    expect(second).not.toEqual(first);
  });

  it('steps over, into and out, and remembers the way', async () => {
    const w = await shop();
    await w.stopAt('src/cart.js', 'sum');
    const { id } = await w.start({ path: 'src/cart.js' });
    await w.paused(id);
    expect((await w.step(id, 'into')).at).toMatchObject({
      path: 'src/price.js',
      symbolId: 'src/price.js#price',
    });
    expect((await w.step(id, 'over')).at?.line).toBe(3);
    expect((await w.step(id, 'out')).at?.path).toBe('src/cart.js');
    expect(w.paths.at(-1)).toEqual([
      'src/cart.js#Cart.total',
      'src/price.js#price',
      'src/cart.js#Cart.total',
    ]);
  });

  it('goes around packages, unless the person wants to see them', async () => {
    const files = {
      'node_modules/lib/index.js': 'module.exports = (f) => {\n  const x = 1;\n  return f(x);\n};\n',
      'use.js': `const lib = require('lib');\nconst out = lib((x) => {\n  return x + 1; // inner\n}); // call\nconsole.log(out);\n`,
      'package.json': '{}',
    };
    const w = await debugWorld(files);
    await w.debug.setBreakpoint({ path: 'use.js', line: 2 });
    const { id } = await w.start({ path: 'use.js' });
    await w.paused(id);
    expect((await w.step(id, 'into')).at?.line).toBe(3);
    const from = (await w.debug.stack(id)).map((frame) => [frame.from, frame.source]);
    expect(from[1]).toEqual(['package', 'lib/index.js']);
    await w.debug.stop(id);
    w.settings.debug.skipPackages = false;
    const again = await w.debug.again(id);
    await w.paused(again.id);
    await w.step(again.id, 'into');
    expect((await w.debug.stack(again.id))[0]).toMatchObject({ from: 'package', source: 'lib/index.js' });
  });

  it('shows what an await came from, and steps past it', async () => {
    const w = await debugWorld({
      'package.json': '{"type":"module"}',
      'wait.js': `const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function brew(name) {
  await pause(5); // wait
  return name; // done
}
async function serve() {
  const cup = await brew('Mint');
  return cup;
}
await serve();
`,
    });
    await w.stopAt('wait.js', 'wait');
    const { id } = await w.start({ path: 'wait.js' });
    await w.paused(id);
    await w.step(id, 'over');
    expect((await w.debug.sessions())[0]?.paused?.at?.line).toBe(4);
    const stack = await w.debug.stack(id);
    expect(stack.find((frame) => frame.name.includes('serve'))).toMatchObject({
      earlier: true,
      path: 'wait.js',
      line: 7,
    });
  });
});

describe('errors', () => {
  const files = {
    'fail.js': `function check(tea) {
  if (!tea) throw new TypeError('No tea'); // throw
}
try { check(); } catch {}
check();
`,
  };
  it('stops at the ones nobody catches', async () => {
    const w = await debugWorld(files);
    const { id } = await w.start({ path: 'fail.js' });
    const stop = await w.paused(id);
    expect(stop).toMatchObject({ why: 'exception', text: 'TypeError: No tea', at: { line: 2 } });
    expect((await w.debug.stack(id))[1]?.line).toBe(5);
    expect((await w.values(id)).thrown?.value).toBe('TypeError: No tea');
    await w.goOn(id);
    expect((await w.ended(id))?.exitCode).toBe(1);
    expect(w.lines.some((l) => l.kind === 'error' && l.text.includes('No tea'))).toBe(true);
  });
  it('stops at all of them, or at none', async () => {
    const w = await debugWorld(files);
    await w.debug.stopOnErrors('all');
    const { id } = await w.start({ path: 'fail.js' });
    await w.paused(id);
    expect((await w.debug.stack(id))[1]?.line).toBe(4);
    await w.debug.stopOnErrors('never');
    await w.goOn(id);
    expect((await w.ended(id))?.exitCode).toBe(1);
  });
});

describe('errors in ES modules', () => {
  const start = async (files: Record<string, string>) => {
    const w = await debugWorld({ 'package.json': '{"type":"module"}', ...files });
    const { id } = await w.start({ path: 'start.js' });
    return { w, id };
  };
  it.each([
    ['a function', 'function make(o) {\n  return o.a.b;\n}\nmake({});\n'],
    ['one that is awaited', 'async function make(o) {\n  return o.a.b;\n}\nawait make({});\n'],
    [
      'one that waited itself, called by another',
      'async function make(o) {\n  await 1; return o.a.b;\n}\nasync function all() { await make({}); }\nawait all();\n',
    ],
  ])('stops at the one from %s, with its values', async (_, text) => {
    const { w, id } = await start({ 'start.js': text });
    expect(await w.paused(id)).toMatchObject({
      why: 'exception',
      text: expect.stringContaining("reading 'b'"),
      at: { path: 'start.js', line: 2, symbolId: 'start.js#make' },
    });
    expect((await w.values(id)).o?.value).toBe('{}');
    await w.goOn(id);
    // Once is enough.
    expect((await w.ended(id))?.exitCode).toBe(1);
    expect(w.states.filter((s) => s.paused).every((s) => s.paused?.n === 1)).toBe(true);
  });
  it('stops at the end when it comes from the language itself, and shows where it was', async () => {
    const { w, id } = await start({
      'start.js': `import { readFileSync } from 'node:fs';\nfunction read() {\n  return readFileSync('gone.txt');\n}\nread();\n`,
    });
    expect(await w.paused(id)).toMatchObject({
      why: 'exception',
      text: expect.stringContaining('ENOENT'),
      at: { path: 'start.js', line: 3, symbolId: 'start.js#read' },
    });
    expect((await w.debug.stack(id)).filter((f) => f.path).map((f) => f.line)).toEqual([3, 5]);
    await w.goOn(id);
    expect((await w.ended(id))?.exitCode).toBe(1);
  });
  it('leaves alone what is caught, also while it steps', async () => {
    const { w, id } = await start({
      'start.js': `import { helper } from './helper.js';
const bad = (o) => o.a.b;
async function late() { await 1; return bad({}); }
for (let i = 0; i < 500; i++) try { bad({}); } catch {}
late().catch(() => {});
try { await late(); } catch {}
debugger;
helper();
console.log('fine');
`,
      'helper.js': 'export function helper() {\n  try {\n    null.x();\n  } catch {}\n  return 1;\n}\n',
    });
    expect(await w.paused(id)).toMatchObject({ why: 'statement', at: { line: 7 } });
    expect((await w.step(id, 'over')).at?.line).toBe(8);
    expect((await w.step(id, 'over')).at?.line).toBe(9);
    await w.goOn(id);
    expect((await w.ended(id))?.exitCode).toBe(0);
    expect(w.text()).toContain('fine');
  });
});

describe('values', () => {
  it('reads like a person would write it', async () => {
    const w = await debugWorld({
      'values.js': `class Tea { #secret = 1; constructor(n) { this.name = n; this.minutes = 4; } get label() { return this.name + '!'; } get broken() { throw new Error('no'); } }
function look() {
  const tea = new Tea('Assam');
  const list = Array.from({ length: 250 }, (_, i) => i);
  const map = new Map([['Mint', tea], [{ a: 1 }, 2]]);
  const set = new Set([1, 'two']);
  const date = new Date(0), error = new RangeError('Too hot');
  const long = 'x'.repeat(5000), big = 12n, nothing = null, zero = -0;
  const cart = { items: [tea], 'odd name': true, brew() {} };
  let count = 1;
  debugger;
  return [tea, list, map, set, date, error, long, big, nothing, zero, cart, count].length;
}
look.call({ shop: { teas: ['Mint', 'Assam'] } });
`,
    });
    const { id } = await w.start({ path: 'values.js' });
    expect(await w.paused(id)).toMatchObject({ why: 'statement', at: { line: 11 } });
    const all = await w.values(id);
    const said = Object.fromEntries(Object.entries(all).map(([name, { value }]) => [name, value]));
    expect(said).toMatchObject({
      tea: 'Tea { name: "Assam", minutes: 4 }',
      map: expect.stringContaining('"Mint" => Tea'),
      set: 'Set(2) { 1, "two" }',
      error: 'RangeError: Too hot',
      big: '12n',
      nothing: 'null',
      zero: '-0',
      cart: 'Object' in said ? '' : expect.stringContaining('items: '),
      count: '1',
    });
    expect(said.long).toContain('(5,000 characters)');
    expect(said.date).toMatch(/^Date (1970-01-01|1969-12-31) /);
    expect(all.list).toMatchObject({ size: 250 });
    const part = await w.debug.inside(id, all.list?.ref as string, 200, 100);
    expect(part.more).toBe(false);
    expect(part.values[0]).toMatchObject({ name: '200', value: '200' });
    expect((await w.debug.inside(id, all.list?.ref as string, 0, 100)).more).toBe(true);
    expect(await w.inside(id, all.map)).toMatchObject({
      '"Mint"': 'Tea { name: "Assam", minutes: 4 }',
      '{ a: 1 }': '2',
    });

    // Getters wait until they're asked.
    const tea = (await w.debug.inside(id, all.tea?.ref as string)).values;
    const label = tea.find(({ name }) => name === 'label');
    expect(label).toMatchObject({ lazy: true });
    expect((await w.debug.inside(id, label?.ref as string)).values).toMatchObject([
      { name: 'label', value: '"Assam!"' },
    ]);
    const broken = tea.find(({ name }) => name === 'broken');
    expect((await w.debug.inside(id, broken?.ref as string)).values[0]?.value).toBe('threw Error: no');
    expect(tea.find(({ name }) => name === '#secret')?.value).toBe('1');

    // Changing.
    const local = (await w.debug.scopes(id, (await w.debug.stack(id))[0]?.id as string))[0];
    expect((await w.debug.setValue(id, local?.ref as string, 'count', 'count + 41')).value).toBe('42');
    expect((await w.debug.evaluate(id, 'count', { look: true })).value).toBe('42');
    // The list says so too, and also after a question changed something.
    expect((await w.values(id)).count?.value).toBe('42');
    await w.debug.evaluate(id, 'count = 7');
    expect((await w.values(id)).count?.value).toBe('7');
    expect((await w.debug.setValue(id, all.tea?.ref as string, 'name', '"Mint"')).value).toBe('"Mint"');
    await expect(w.debug.setValue(id, local?.ref as string, 'tea', 'nowhere')).rejects.toThrow(
      "tea couldn't be changed",
    );

    // Hovering never changes anything.
    expect((await w.debug.evaluate(id, 'this.shop.teas[0]', { look: true })).value).toBe('"Mint"');
    await expect(w.debug.evaluate(id, 'list.push(1)', { look: true })).rejects.toMatchObject({
      code: 'may-change',
    });
    expect((await w.debug.evaluate(id, '{ a: list.length }')).value).toBe('{ a: 250 }');
    await expect(w.debug.evaluate(id, 'nowhere')).rejects.toThrow('nowhere is not defined');
    await w.until(
      'the answers',
      () => w.lines.filter((l) => l.kind === 'answer' || l.kind === 'problem').length === 3,
    );

    const old = all.tea?.ref as string;
    await w.goOn(id);
    await w.ended(id);
    await expect(w.debug.inside(id, old)).rejects.toThrow();
  });
});

describe('programs', () => {
  it('keeps what the person tells every Node, and no other debugger', async () => {
    const before = process.env.NODE_OPTIONS;
    process.env.NODE_OPTIONS = '--no-deprecation --inspect-brk=127.0.0.1:1';
    try {
      const w = await debugWorld({ 'say.js': "console.log('quiet', process.noDeprecation === true);\n" });
      const { id } = await w.start({ path: 'say.js' });
      expect((await w.ended(id))?.exitCode).toBe(0);
      expect(w.text()).toEqual(['quiet true']);
    } finally {
      if (before === undefined) delete process.env.NODE_OPTIONS;
      else process.env.NODE_OPTIONS = before;
    }
  });

  it('offers the file where a program without any other sign begins', async () => {
    const w = await shop();
    expect((await w.debug.targets()).map(({ title }) => title)).toEqual(['src/cart.js']);
  });

  it('shows what a program writes while it waits for another one', async () => {
    const w = await debugWorld({
      'wait.js': `const { execFileSync } = require('child_process');
console.log('before'); // before
execFileSync(process.execPath, ['-e', 'console.log("inside"); setTimeout(() => {}, 1500)'], { stdio: 'inherit' });
console.log('after'); // after
`,
    });
    const { id } = await w.start({ path: 'wait.js' });
    // It can't tell its debugger anything while it waits, and its lines are shown anyway.
    await w.until('the line of the other one', () => w.text().includes('inside'), 5000);
    expect((await w.debug.sessions())[0]?.state).toBe('running');
    await w.ended(id);
    expect(w.text()).toEqual(['before', 'inside', 'after']);
    expect(w.lines.map((l) => l.at?.line).filter(Boolean)).toEqual([2, 4]);
  });

  it('shows what a program writes, with things that can be opened, and lets a person answer it', async () => {
    const w = await debugWorld({
      'ask.js': `console.log({ teas: [1, 2, 3], shop: 'The one at the corner of the long street', open: true, more: { a: 1 } });
console.log('red \\u001b[31mtext\\u001b[0m'); // red
console.error('careful'); // careful
process.stdout.write('Your name? ');
process.stdin.once('data', (d) => { console.log('Hello', String(d).trim()); process.exit(3); });
`,
    });
    const { id } = await w.start({ path: 'ask.js' });
    await w.until('the question', () => w.text().includes('Your name? '));
    expect(w.lines[0]?.text).toMatch(/^\{ teas: Array\(3\), shop: "The one/);
    expect(await w.inside(id, w.lines[0]?.value)).toMatchObject({ open: 'true', teas: 'Array(3) [1, 2, 3]' });
    expect(w.lines[1]).toMatchObject({ text: 'red text', at: { path: 'ask.js', line: 2 } });
    expect(w.lines.find((l) => l.text === 'careful')).toMatchObject({ kind: 'error', at: { line: 3 } });
    await w.debug.type(id, 'Sam');
    expect((await w.ended(id))?.exitCode).toBe(3);
    expect(w.text()).toContain('Hello Sam');
    expect(w.lines.filter((l) => l.kind === 'asked').map((l) => l.text)).toEqual(['Sam']);
    expect(w.text().indexOf('Sam')).toBeLessThan(w.text().indexOf('Hello Sam'));
    const all = await w.debug.lines(id);
    expect(all.map((l) => l.n)).toEqual(all.map((_, i) => i + 1));
    expect(await w.debug.lines(id, all.length)).toEqual([]);
  });

  it('knows where a line was written, also when this computer is busy with something else', async () => {
    const w = await debugWorld({
      'lines.js': `let n = 0;
const timer = setInterval(() => {
  console.log('line', ++n); // here
  if (n === 40) clearInterval(timer);
}, 4);
`,
    });
    // Our own program stands still again and again, for longer than lines wait to be handed on.
    const busy = setInterval(() => {
      const end = Date.now() + 90;
      while (Date.now() < end);
    }, 5);
    try {
      const { id } = await w.start({ path: 'lines.js' });
      await w.ended(id);
    } finally {
      clearInterval(busy);
    }
    expect(w.lines.filter((l) => l.at?.line === 3)).toHaveLength(40);
  });

  it('keeps up with one that writes far too much', async () => {
    const w = await debugWorld({
      'flood.js': `for (let i = 0; i < 60000; i++) process.stdout.write('line ' + i + '\\n');\n`,
    });
    const { id } = await w.start({ path: 'flood.js' });
    await w.ended(id);
    expect(w.lines.length).toBeLessThan(20_000);
    expect(w.text().at(-1)).toBe('line 59999');
    expect((await w.debug.lines(id)).length).toBeLessThanOrEqual(5000);
  });

  it('follows workers and the programs a program starts, each on its own', async () => {
    const w = await debugWorld({
      'main.js': `const { Worker } = require('worker_threads');
const { spawn } = require('child_process');
new Worker(__dirname + '/worker.js');
spawn(process.execPath, [__dirname + '/child.js'], { stdio: 'inherit' });
`,
      'worker.js': 'const inWorker = 1;\nconsole.log(inWorker); // work\n',
      'child.js': 'const inChild = 2;\nconsole.log(inChild); // child\nsetInterval(() => {}, 1000);\n',
    });
    await w.stopAt('worker.js', 'work');
    await w.stopAt('child.js', 'child');
    const { id } = await w.start({ path: 'main.js' });
    const threads = await w.until('both', async () => {
      const list = (await w.debug.sessions())[0]?.threads.filter((t) => t.paused) ?? [];
      return list.length === 2 && list;
    });
    const files = await Promise.all(threads.map(async (t) => (await w.debug.stack(id, t.id))[0]?.path));
    expect(files.sort()).toEqual(['child.js', 'worker.js']);
    expect(threads.map((t) => t.name).sort()).toEqual(['Worker worker.js', 'child.js']);
    const pid = Number((await w.debug.evaluate(id, 'process.pid')).value);
    await w.debug.stop(id);
    expect((await w.ended(id))?.exitCode).toBe(null);
    await w.until('it to be gone', () => !isAlive(pid));
  });

  it('ends everything when the project closes', async () => {
    const w = await debugWorld({
      'stay.js':
        'console.log(process.pid);\nsetInterval(() => {}, 1000);\nprocess.on("SIGTERM", () => {});\n',
    });
    await w.start({ path: 'stay.js' });
    await w.start({ path: 'stay.js' });
    const pids = await w.until('both', () => w.lines.length === 2 && w.text().map(Number));
    w.emitter.emit('projects:closed', { id: 'test' });
    expect(await w.debug.sessions()).toEqual([]);
    for (const pid of pids) await w.until('it to be gone', () => !isAlive(pid));
  });

  it('says when something cannot be started', async () => {
    const w = await debugWorld({
      'notes.md': '# Notes',
      'package.json': '{"scripts":{"start":"node gone.js"}}',
    });
    await expect(w.start({ path: 'notes.md' })).rejects.toMatchObject({ code: 'cant-start' });
    await expect(w.start({ targetId: 'node:script::nope' })).rejects.toMatchObject({ code: 'target-gone' });
    expect(await w.debug.sessions()).toEqual([]);
  });
});
