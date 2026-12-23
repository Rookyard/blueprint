import { describe, expect, it } from 'vitest';
import { atlasOf } from './atlas';
import { arrange, keepArranged, laneBack, laneThrough, type Point, stillClear, wirePath } from './layout';
import { pinIn, pinOut, sizeOf } from './measure';
import { buildScene, groupFiles, MOST_BOXES, type Scene, splitParam } from './scene';
import type { Scope } from './scope';
import { bigGraph, makeGraph, OTHERS } from './testing';
import { sayBox, sayLink } from './words';

const sceneOf = (graph: ReturnType<typeof makeGraph>, scope: Scope, options = {}) =>
  buildScene(atlasOf(graph), scope, options);
const ids = (scene: Scene) => scene.boxes.map((b) => b.id).sort();
const box = (scene: Scene, id: string) => {
  const found = scene.boxes.find((b) => b.id === id);
  if (!found) throw new Error(`${id} isn't on the sheet`);
  return found;
};

const kettle = () =>
  makeGraph(
    {
      'src/app/App.ts': 'App:component App.finish',
      'src/lib/brews.ts': 'addBrew loadBrews KEY:value',
      'src/lib/store.ts': 'readStore writeStore',
      'src/hooks/timer.ts': 'useTimer:hook',
      ...OTHERS,
    },
    [
      'App>useTimer calls 5',
      'App>App.finish uses 5',
      'App>loadBrews uses 3',
      'App.finish>addBrew calls 8',
      'addBrew>loadBrews calls 4',
      'addBrew>writeStore calls 6',
      'loadBrews>readStore calls 14',
    ],
  );

describe('pins', () => {
  it('come in the order the code uses things, one for each thing', () => {
    const graph = makeGraph({ 'src/a.ts': 'top one two three' }, [
      'top>three calls 2',
      'top>one calls 9',
      'top>two uses 4',
      'top>two calls 12',
      'top>three calls 20',
    ]);
    const scene = sceneOf(graph, { at: 'box', id: 'src/a.ts#top' });
    const pins = box(scene, 'src/a.ts#top').outputs;
    expect(pins.map((p) => p.label)).toEqual(['three', 'two', 'one']);
    expect(pins[1]?.link?.kind).toBe('calls');
    expect(pins[0]?.link?.sites.map((s) => s.range.start.line)).toEqual([2, 20]);
  });
  it('split the props of a component', () => {
    const pins = splitParam({
      name: '{ tea, chosen = false, onChoose, ...rest }',
      type: '{ tea: Tea; chosen?: boolean; onChoose(tea: Tea): void }',
    });
    expect(pins.map((p) => [p.label, p.type, p.optional])).toEqual([
      ['tea', 'Tea', false],
      ['chosen', 'boolean', true],
      ['onChoose', 'function', false],
      ['...rest', undefined, false],
    ]);
    expect(splitParam({ name: 'done', type: '() => void' })).toHaveLength(1);
    expect(splitParam({ name: '{ a: { b }, c }', type: 'Props' }).map((p) => p.label)).toEqual(['a', 'c']);
  });
  it('line up with the wires that leave them', () => {
    const scene = sceneOf(kettle(), { at: 'box', id: 'src/app/App.ts#App' });
    const app = box(scene, 'src/app/App.ts#App');
    const heights = app.outputs.map((p) => pinOut(app, p.id, sizeOf(app)).y);
    expect(new Set(heights).size).toBe(3);
    expect(Math.max(...heights)).toBeLessThan(sizeOf(app).height);
  });
});

describe('the whole project', () => {
  it('counts connections between areas and leaves out the ones inside', () => {
    const scene = sceneOf(kettle(), { at: 'project' });
    expect(ids(scene)).toEqual(['area:src/app', 'area:src/hooks', 'area:src/lib', 'area:src/other']);
    const wire = scene.wires.find((w) => w.to === 'area:src/lib');
    expect(wire?.from).toBe('area:src/app');
    expect(wire?.links).toHaveLength(2);
    expect(scene.wires.some((w) => w.from === w.to)).toBe(false);
  });
  it('goes straight to files when there is only one area', () => {
    const scene = sceneOf(makeGraph({ 'src/a/x.ts': 'one', 'src/a/y.ts': 'two' }, ['one>two']), {
      at: 'project',
    });
    expect(ids(scene)).toEqual(['src/a/x.ts', 'src/a/y.ts']);
  });
  it('shows the files of the only folder with code in it, with tests and examples beside them', () => {
    const graph = makeGraph(
      { 'src/a/core.ts': 'one', 'src/a/types.ts': 'two', 'src/a/words.ts': 'say', 'tests/t.ts': 'test' },
      ['one>two', 'one>say', ...Array.from({ length: 9 }, (_, i) => `test>say calls ${i + 2}`)],
    );
    graph.areas = [
      { ...graph.areas[0], files: Object.keys(graph.files).filter((f) => f.startsWith('src')) },
      { id: 'area:tests', name: 'Tests', folder: 'tests', files: ['tests/t.ts'] },
      { id: 'area:examples', name: 'Examples', folder: 'examples', files: ['examples/e.ts'] },
    ] as typeof graph.areas;
    const scene = sceneOf(graph, { at: 'project' });
    expect(ids(scene)).toEqual([
      'area:examples',
      'area:tests',
      'src/a/core.ts',
      'src/a/types.ts',
      'src/a/words.ts',
    ]);
    expect(box(scene, 'area:tests')).toMatchObject({ look: 'short', outside: true });
    // The same with more folders: the project's own ones are what the picture is about.
    graph.areas.push({ id: 'area:src/b', name: 'B', folder: 'src/b', files: ['src/a/words.ts'] });
    graph.areas.push({ id: 'area:src/other', name: 'Other', folder: '', files: Object.keys(OTHERS) });
    const both = sceneOf({ ...graph }, { at: 'project' });
    expect(both.boxes.map((b) => [b.name, b.look])).toEqual(
      expect.arrayContaining([
        ['Tests', 'short'],
        ['B', 'group'],
      ]),
    );
  });
});

describe('a small project', () => {
  const languages = (graph: ReturnType<typeof makeGraph>) => {
    for (const file of Object.values(graph.files)) {
      const end = file.path.split('.').pop() ?? '';
      file.language = ({ html: 'html', css: 'css', cpp: 'cpp', h: 'cpp' } as const)[end] ?? 'javascript';
    }
    return graph;
  };
  const drawn = (scene: Scene) =>
    scene.wires
      .filter((w) => !w.minor)
      .map((w) => `${w.from} > ${w.to}`)
      .sort();

  it('shows its files, also one that only starts the others', () => {
    const scene = sceneOf(
      makeGraph({ 'src/a/x.ts': 'one', 'src/b/y.ts': 'two', 'main.ts': '' }, ['main.ts>one']),
      {
        at: 'project',
      },
    );
    expect(ids(scene)).toEqual(['main.ts', 'src/a/x.ts', 'src/b/y.ts']);
    expect(drawn(scene)).toEqual(['main.ts > src/a/x.ts']);
  });
  it('says once what a page loads, with the pages first', () => {
    const graph = makeGraph(
      {
        'index.html': 'menu:component',
        'order.html': '',
        'css/base.css': 'top:style root:value',
        'css/order.css': 'form:style',
        'js/menu.js': 'draw',
        'js/basket.js': 'read',
      },
      [
        'index.html>order.html uses',
        'order.html>index.html uses',
        'index.html>css/base.css uses',
        'index.html>js/menu.js uses',
        'order.html>css/base.css uses',
        'order.html>css/order.css uses',
        // Said already by the page that loads both.
        'form>root uses',
        'draw>top uses',
        'draw>menu uses',
        'draw>read calls',
      ],
    );
    const scene = sceneOf(languages(graph), { at: 'project' });
    expect(drawn(scene)).toEqual([
      'index.html > css/base.css',
      'index.html > js/menu.js',
      'js/menu.js > js/basket.js',
      'order.html > css/base.css',
      'order.html > css/order.css',
    ]);
    const { places } = arrange(scene);
    const left = (id: string) => places.get(id)?.x ?? Number.NaN;
    expect(left('index.html')).toBe(left('order.html'));
    expect(left('index.html')).toBeLessThan(left('css/base.css'));
    expect(left('index.html')).toBeLessThan(left('js/menu.js'));
  });
  it('keeps an app in front of its parts when they use the stylesheet beside it', () => {
    const files = {
      'src/App.tsx': 'App:component',
      'src/styles.css': 'card:style',
      'src/parts/Card.tsx': 'Card',
    };
    const graph = languages(makeGraph({ ...files, ...OTHERS }, ['App>Card renders', 'Card>card uses']));
    const [app, parts] = [
      graph.areas.find((area) => area.files.includes('src/App.tsx'))?.id,
      graph.areas.find((area) => area.files.includes('src/parts/Card.tsx'))?.id,
    ];
    expect(graph.areas.find((area) => area.id === app)?.files).toContain('src/styles.css');
    expect(drawn(sceneOf(graph, { at: 'project' }))).toEqual([`${app} > ${parts}`]);
  });
  it('keeps the wires between pages when they say something', () => {
    const files = { 'index.html': '', 'about.html': '', 'base.html': '' };
    const only = sceneOf(languages(makeGraph(files, ['index.html>about.html uses'])), { at: 'project' });
    expect(drawn(only)).toEqual(['index.html > about.html']);
    const styled = { ...files, 'look.css': 'heading:style' };
    const calls = ['about.html>base.html extends', 'about.html>heading uses', 'base.html>look.css uses'];
    const built = sceneOf(languages(makeGraph(styled, calls)), { at: 'project' });
    expect(drawn(built)).toEqual(['about.html > base.html', 'about.html > look.css', 'base.html > look.css']);
  });
  it('puts a header into the box of the code it announces', () => {
    const graph = makeGraph(
      {
        'include/mix.h': 'Mixer:class',
        'include/voice.h': 'Voice:class',
        'src/mix.cpp': 'add',
        'src/main.cpp': 'main',
      },
      ['main>Mixer creates', 'main>add calls'],
    );
    const scene = sceneOf(languages(graph), { at: 'project' });
    expect(ids(scene)).toEqual(['include/voice.h', 'src/main.cpp', 'src/mix.cpp']);
    expect(box(scene, 'src/mix.cpp').rows.map((row) => row.id)).toEqual(['src/mix.cpp#add', 'include/mix.h']);
    expect(scene.wires.map((w) => w.toPin).sort()).toEqual(['include/mix.h', 'src/mix.cpp#add']);
  });
});

describe('an area', () => {
  it('wires the exact functions, and other areas as one small box each', () => {
    const scene = sceneOf(kettle(), { at: 'area', area: 'area:src/lib' });
    expect(ids(scene)).toEqual(['area:src/app', 'src/lib/brews.ts', 'src/lib/store.ts']);
    expect(box(scene, 'area:src/app').outside).toBe(true);
    const wire = scene.wires.find((w) => w.toPin === 'src/lib/store.ts#writeStore');
    expect(wire?.fromPin).toBe('src/lib/brews.ts#addBrew');
    // Nested functions count as the thing they're in.
    expect(scene.wires.some((w) => w.toPin === 'src/lib/brews.ts#addBrew' && w.from === 'area:src/app')).toBe(
      true,
    );
  });
  it('says when a folder was only listed', () => {
    const graph = makeGraph({ 'src/a/x.ts': 'one', 'src/b/y.ts': '', 'src/b/z.ts': '', ...OTHERS });
    const where = () => box(sceneOf({ ...graph }, { at: 'project' }), 'area:src/b').where;
    expect(where()).toBe('2 files, 0 boxes');
    const file = graph.files['src/b/z.ts'];
    if (file) file.problem = 'This project is very big, so this file is only listed.';
    expect(where()).toBe('2 files, only listed');
  });
  it('shows what a class can do when the file is about that class', () => {
    const methods = ['open', 'pour', 'close'].map((m) => `Kettle.${m}:method`).join(' ');
    const many = Array.from({ length: 12 }, (_, i) => `Shelf.put${i}:method`).join(' ');
    const graph = makeGraph(
      {
        'src/a/kettle.ts': `Kettle:class ${methods}`,
        'src/a/shelf.ts': `Shelf:class ${many}`,
        'src/a/use.ts': 'use',
      },
      ['use>Kettle.pour', 'use>Shelf.put11', 'use>Shelf.put0'],
    );
    const scene = sceneOf(graph, { at: 'project' });
    expect(box(scene, 'src/a/kettle.ts').rows.map((r) => [r.name, r.inner ?? false])).toEqual([
      ['Kettle', false],
      ['open', true],
      ['pour', true],
      ['close', true],
    ]);
    expect(scene.wires.find((w) => w.to === 'src/a/kettle.ts')?.toPin).toBe('src/a/kettle.ts#Kettle.pour');
    // With too many, the ones others use come first, and the rest is counted.
    const shelf = box(scene, 'src/a/shelf.ts').rows;
    expect(shelf.map((r) => r.name)).toEqual(expect.arrayContaining(['Shelf', 'put0', 'put11']));
    expect(shelf.at(-1)?.more).toBe(12 - (shelf.length - 2));
  });
  it('shows folders when it has too many files', () => {
    const files = Array.from({ length: 40 }, (_, i) => `src/lib/part${i % 4}/file${i}.ts`);
    const groups = groupFiles([...files, 'src/lib/index.ts'], 'src/lib');
    expect(groups).toHaveLength(5);
    expect(groupFiles(files.slice(0, 5), 'src/lib')).toHaveLength(5);
  });
});

describe('a file', () => {
  it('has its own boxes in full and its neighbors small', () => {
    const scene = sceneOf(kettle(), { at: 'file', path: 'src/lib/brews.ts' });
    expect(box(scene, 'src/lib/brews.ts#addBrew').look).toBe('full');
    expect(box(scene, 'src/lib/brews.ts#KEY').look).toBe('chip');
    expect(box(scene, 'src/lib/store.ts#readStore')).toMatchObject({ look: 'short', outside: true });
    expect(scene.hidden).toBe(0);
  });
  it('shows a box that is still being typed, until the real one is there', () => {
    const graph = kettle();
    const real = graph.symbols['src/lib/brews.ts#addBrew'];
    if (!real) throw new Error('missing');
    const draft = { ...real, id: 'src/lib/brews.ts#fresh', name: 'fresh' };
    const scope: Scope = { at: 'file', path: 'src/lib/brews.ts' };
    expect(box(sceneOf(graph, scope, { drafts: [draft] }), draft.id).draft).toBe(true);
    const saved = { ...graph, symbols: { ...graph.symbols, [draft.id]: draft } };
    expect(box(sceneOf(saved, scope, { drafts: [draft] }), draft.id).draft).toBe(false);
  });
  it('ties a class to its methods', () => {
    const graph = makeGraph({ 'src/a.py': 'Writer:class Writer.line:method Writer.write:method' }, [
      'Writer.write>Writer.line',
    ]);
    const scene = sceneOf(graph, { at: 'file', path: 'src/a.py' });
    const has = scene.wires.filter((w) => w.kind === 'has');
    expect(has.map((w) => w.to)).toEqual(['src/a.py#Writer.line', 'src/a.py#Writer.write']);
  });
});

describe('stylesheets', () => {
  const rules = Array.from({ length: 9 }, (_, i) => `.r${i}`);
  const made = () => {
    const graph = makeGraph(
      {
        'src/a/Cart.tsx': 'Cart:component',
        'src/a/Cart.module.css': rules.map((rule) => `${rule}:style`).join(' '),
        'src/a/colors.css': ':root:value',
        'src/a/other.ts': 'other',
      },
      [
        ...rules.map((_, i) => `src/a/Cart.tsx#Cart>src/a/Cart.module.css#.r${i} uses ${i + 2}`),
        ...rules.map((_, i) => `src/a/Cart.module.css#.r${i}>src/a/colors.css# uses ${i + 2}`),
        'src/a/Cart.tsx#Cart>other',
      ],
    );
    for (const file of Object.values(graph.files)) if (file.path.endsWith('.css')) file.language = 'css';
    return graph;
  };
  it('are one box from outside, with their rules inside', () => {
    const cart = 'src/a/Cart.tsx#Cart';
    const around = sceneOf(made(), { at: 'box', id: cart });
    expect(ids(around)).toEqual([cart, 'src/a/Cart.module.css', 'src/a/other.ts#other'].sort());
    expect(around.wires.find((wire) => wire.to.endsWith('.css'))?.links[0]?.sites).toHaveLength(9);
    const inside = sceneOf(made(), { at: 'file', path: 'src/a/Cart.module.css' });
    expect(ids(inside)).toContain('src/a/Cart.module.css#.r3');
    expect(ids(inside)).not.toContain('src/a/Cart.module.css');
    expect(inside.wires.filter((wire) => wire.from === cart)).toHaveLength(9);
  });
  it('stand in the box of the component they are for', () => {
    const scene = sceneOf(made(), { at: 'project' });
    expect(ids(scene)).toEqual(['src/a/Cart.tsx', 'src/a/colors.css', 'src/a/other.ts']);
    expect(box(scene, 'src/a/Cart.tsx').rows.map((row) => row.name)).toEqual(['Cart', 'Cart.module.css']);
  });
});

describe('around one box', () => {
  it('has only what touches it', () => {
    const scene = sceneOf(kettle(), { at: 'box', id: 'src/lib/brews.ts#addBrew' });
    expect(ids(scene)).toEqual([
      'src/app/App.ts#App.finish',
      'src/lib/brews.ts#addBrew',
      'src/lib/brews.ts#loadBrews',
      'src/lib/store.ts#writeStore',
    ]);
    expect(box(scene, 'src/lib/brews.ts#loadBrews').moreOut).toBe(1);
  });
  it('grows by steps, and opens more from a pin', () => {
    const scope: Scope = { at: 'box', id: 'src/lib/brews.ts#addBrew' };
    expect(ids(sceneOf(kettle(), scope, { reach: 2 }))).toContain('src/lib/store.ts#readStore');
    const opened = new Set(['src/lib/brews.ts#loadBrews out']);
    const scene = sceneOf(kettle(), scope, { opened });
    expect(ids(scene)).toContain('src/lib/store.ts#readStore');
    expect(ids(scene)).not.toContain('src/hooks/timer.ts#useTimer');
    expect(box(scene, 'src/lib/brews.ts#loadBrews').look).toBe('full');
  });
  it('keeps recursive calls on the box itself', () => {
    const graph = makeGraph({ 'src/a.ts': 'walk other' }, ['walk>walk calls 3', 'walk>other']);
    const scene = sceneOf(graph, { at: 'box', id: 'src/a.ts#walk' });
    expect(scene.boxes).toHaveLength(2);
    expect(scene.wires.some((w) => w.from === w.to)).toBe(true);
    const { places } = arrange(scene);
    expect(places.size).toBe(2);
  });
  it('survives boxes that call each other', () => {
    const graph = makeGraph({ 'src/a.ts': 'ping pong' }, ['ping>pong', 'pong>ping']);
    const scene = sceneOf(graph, { at: 'box', id: 'src/a.ts#ping' }, { reach: 3 });
    expect(scene.boxes).toHaveLength(2);
    expect(scene.wires).toHaveLength(2);
    expect(arrange(scene).places.size).toBe(2);
  });
});

describe('big projects', () => {
  const graph = bigGraph(3000);
  const atlas = atlasOf(graph);
  const hub = 'src/screens/group0/file0.ts#thing3';
  const scopes: Scope[] = [
    { at: 'project' },
    { at: 'area', area: 'area:src/lib' },
    { at: 'file', path: 'src/screens/group0/file0.ts' },
    { at: 'box', id: hub },
  ];
  it.each(scopes)('never puts more than about 40 boxes on a sheet: $at', (scope) => {
    for (const reach of [1, 3]) {
      const scene = buildScene(atlas, scope, { reach });
      expect(scene.boxes.length).toBeGreaterThan(1);
      expect(scene.boxes.length).toBeLessThanOrEqual(MOST_BOXES);
      expect(new Set(scene.boxes.map((b) => b.id)).size).toBe(scene.boxes.length);
    }
  });
  it('says how many are left out, and keeps what was asked for', () => {
    const scene = buildScene(atlas, { at: 'box', id: hub });
    const users = atlas.usersOf(hub).length;
    expect(users).toBeGreaterThan(40);
    const shown = scene.wires.filter((w) => w.to === hub).length;
    expect(scene.hidden).toBe(users - shown);
    const far = atlas.usersOf(hub).at(-1)?.from ?? '';
    const more = buildScene(atlas, { at: 'box', id: hub }, { extra: new Set([far]) });
    expect(more.boxes.some((b) => b.id === far)).toBe(true);
  });
  it('draws only the strongest wires when everything is connected', () => {
    const scene = buildScene(atlas, { at: 'project' });
    const major = scene.wires.filter((w) => !w.minor);
    expect(major.length).toBeLessThanOrEqual(20);
    const touched = new Set(major.flatMap((w) => [w.from, w.to]));
    expect(touched.size).toBe(scene.boxes.length);
  });
  it.each(scopes)('never lets boxes overlap: $at', (scope) => {
    const scene = buildScene(atlas, scope, { reach: 2 });
    expectNoOverlap(arrange(scene));
  });
});

function expectNoOverlap({ places, sizes }: ReturnType<typeof arrange>) {
  const all = [...places].map(([id, p]) => ({ id, ...p, ...(sizes.get(id) ?? { width: 0, height: 0 }) }));
  for (const a of all) {
    for (const b of all) {
      if (a.id >= b.id) continue;
      const apart =
        a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
      expect(apart, `${a.id} covers ${b.id}`).toBe(true);
    }
  }
}

describe('places', () => {
  it('puts callers left and calls right', () => {
    const { places } = arrange(sceneOf(kettle(), { at: 'box', id: 'src/lib/brews.ts#addBrew' }));
    const x = (id: string) => places.get(id)?.x ?? Number.NaN;
    expect(x('src/app/App.ts#App.finish')).toBeLessThan(x('src/lib/brews.ts#addBrew'));
    expect(x('src/lib/brews.ts#addBrew')).toBeLessThan(x('src/lib/store.ts#writeStore'));
  });
  it('stay put when code changes, and only new boxes look for room', () => {
    const files = { 'src/a.ts': 'top one two', 'src/b.ts': 'far' };
    const scope: Scope = { at: 'file', path: 'src/a.ts' };
    const before = arrange(sceneOf(makeGraph(files, ['top>one', 'top>two', 'one>far']), scope));
    const grown = makeGraph({ ...files, 'src/a.ts': 'top one two extra' }, [
      'top>one',
      'top>two',
      'top>extra',
      'extra>far',
      'one>far',
    ]);
    const after = keepArranged(sceneOf(grown, scope), before);
    for (const id of ['src/a.ts#top', 'src/a.ts#one', 'src/b.ts#far']) {
      expect(after.places.get(id)?.x).toBe(before.places.get(id)?.x);
    }
    expect(after.places.get('src/a.ts#top')).toEqual(before.places.get('src/a.ts#top'));
    expect(after.places.has('src/a.ts#extra')).toBe(true);
    expectNoOverlap(after);
  });
  it('keep the space between them when one grows by a row', () => {
    const own = { 'src/ui/a.ts': 'a', 'src/ui/b.ts': 'b', 'src/data/d.ts': 'd', 'src/app/m.ts': 'm' };
    const files = { ...own, ...OTHERS };
    const calls = ['m>a', 'm>b', 'm>d'];
    const before = arrange(sceneOf(makeGraph(files, calls), { at: 'project' }));
    const after = keepArranged(
      sceneOf(makeGraph({ ...files, 'src/ui/c.ts': 'c', 'src/data/e.ts': 'e' }, calls), { at: 'project' }),
      before,
    );
    // From the top down, how much air there is between the boxes of one column.
    const air = ({ places, sizes }: ReturnType<typeof arrange>) => {
      const columns = new Map<number, { y: number; height: number }[]>();
      for (const [id, { x, y }] of places) {
        columns.set(x, [...(columns.get(x) ?? []), { y, height: sizes.get(id)?.height ?? 0 }]);
      }
      return [...columns.values()].flatMap((column) => {
        const boxes = column.sort((a, b) => a.y - b.y);
        return boxes.slice(1).map((box, i) => box.y - (boxes[i]!.y + boxes[i]!.height));
      });
    };
    expect(air(before).length).toBeGreaterThan(0);
    expect(air(after)).toEqual(air(before));
  });
  it('take the wires that run under a growing box along', () => {
    const scope: Scope = { at: 'project' };
    const files = { 'src/ui/a.ts': 'a', 'src/app/m.ts': 'm', ...OTHERS };
    const before = arrange(sceneOf(makeGraph(files, ['m>a']), scope));
    const [[id, at]] = [...before.places].filter(([box]) => box.includes('ui')) as [[string, Point]];
    const under = (layout: typeof before) => {
      const [first, last] = layout.via.get([...layout.via.keys()][0] ?? '') ?? [];
      expect(last?.y).toBe(first?.y);
      return (first?.y ?? 0) - (layout.places.get(id)?.y ?? 0) - (layout.sizes.get(id)?.height ?? 0);
    };
    const wire = sceneOf(makeGraph(files, ['m>a']), scope).wires[0]!.id;
    const y = at.y + (before.sizes.get(id)?.height ?? 0) + 30;
    before.via.set(wire, [
      { x: at.x - 14, y },
      { x: at.x + 200, y },
    ]);
    const after = keepArranged(sceneOf(makeGraph({ ...files, 'src/ui/b.ts': 'b' }, ['m>a']), scope), before);
    expect(after.sizes.get(id)?.height).toBeGreaterThan(before.sizes.get(id)?.height ?? 0);
    expect(under(after)).toBe(under(before));
  });
  it('keep the others where they are when a box goes away', () => {
    const scope: Scope = { at: 'file', path: 'src/a.ts' };
    const before = arrange(sceneOf(makeGraph({ 'src/a.ts': 'top one two' }, ['top>one', 'top>two']), scope));
    const after = keepArranged(sceneOf(makeGraph({ 'src/a.ts': 'top two' }, ['top>two']), scope), before);
    expect([...after.places.keys()].sort()).toEqual(['src/a.ts#top', 'src/a.ts#two']);
    expect(after.places.get('src/a.ts#two')).toEqual(before.places.get('src/a.ts#two'));
  });
  it('gives the same drawing for the same code', () => {
    const draw = () => arrange(sceneOf(kettle(), { at: 'file', path: 'src/lib/brews.ts' })).places;
    expect([...draw()]).toEqual([...draw()]);
  });
});

describe('wires', () => {
  it('leave and arrive level', () => {
    const path = wirePath({ x: 0, y: 0 }, { x: 200, y: 90 });
    const [, c1y, , c2y] = /C([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+)/.exec(path)?.slice(1).map(Number) ?? [];
    expect(c1y).toBe(0);
    expect(c2y).toBe(90);
  });
  it('go around when they lead back', () => {
    const path = wirePath({ x: 300, y: 50 }, { x: 0, y: 80 }, [], { y: -20, left: -34, right: 334 });
    expect(path).toContain('-20');
    expect(path.endsWith('0 80')).toBe(true);
  });
  it('never run under a box on the way back', () => {
    const row = (x: number, y: number, width = 160, height = 100) => ({ x, y, width, height });
    // From the lower box on the right to the lower one on the left, with a wider one above it.
    const boxes = [row(0, 0, 200), row(0, 140), row(300, 0, 230), row(300, 140)];
    const from = { x: 460, y: 155 };
    const to = { x: 0, y: 155 };
    const lane = laneBack(from, to, boxes, []);
    for (const b of boxes) {
      expect(lane.y <= b.y - 10 || lane.y >= b.y + b.height + 10).toBe(true);
    }
    // A second one gets a level of its own.
    expect(Math.abs(laneBack(from, to, boxes, [lane]).y - lane.y)).toBeGreaterThanOrEqual(8);
  });
  it('go around a box that lies between, and only then', () => {
    const between = { x: 200, y: 0, width: 100, height: 100 };
    expect(laneThrough({ x: 100, y: 200 }, { x: 400, y: 200 }, [between], [])).toBeNull();
    const lane = laneThrough({ x: 100, y: 40 }, { x: 400, y: 40 }, [between], []);
    expect(lane && (lane.y <= -10 || lane.y >= 110)).toBe(true);
    const via = lane
      ? [
          { x: lane.left, y: lane.y },
          { x: lane.right, y: lane.y },
        ]
      : [];
    expect(stillClear(via, [between])).toBe(true);
    expect(stillClear(via, [{ ...between, y: (lane?.y ?? 0) - 20 }])).toBe(false);
  });
  it('arrive at the head of a box, or at a row', () => {
    const scene = sceneOf(kettle(), { at: 'area', area: 'area:src/lib' });
    const store = box(scene, 'src/lib/store.ts');
    expect(pinIn(store, null).y).toBeLessThan(pinIn(store, 'src/lib/store.ts#readStore').y);
  });
});

describe('words', () => {
  it('say what a wire means', () => {
    const atlas = atlasOf(kettle());
    const say = (from: string, to: string) => {
      const link = atlas.usedIn(from).find((l) => l.to === to);
      return link ? sayLink(link, atlas) : '';
    };
    expect(say('src/app/App.ts#App.finish', 'src/lib/brews.ts#addBrew')).toBe(
      'App calls addBrew in finish, line 8',
    );
    expect(say('src/app/App.ts#App', 'src/app/App.ts#App.finish')).toBe('App uses finish, line 5');
  });
  it('count repeats and say when something is a guess', () => {
    const atlas = atlasOf(
      makeGraph({ 'a.py': 'one two' }, [
        'one>two calls 4 likely',
        'one>two calls 9 likely',
        'two>two calls 2',
      ]),
    );
    const [link] = atlas.usedIn('a.py#one');
    const [self] = atlas.usedIn('a.py#two');
    expect(link && sayLink(link, atlas)).toBe('one probably calls two, 2 times, first on line 4');
    expect(self && sayLink(self, atlas)).toBe('two calls itself, line 2');
  });
  it('describe a box to someone who cannot see it', () => {
    const atlas = atlasOf(kettle());
    const scene = buildScene(atlas, { at: 'file', path: 'src/hooks/timer.ts' });
    expect(sayBox(box(scene, 'src/hooks/timer.ts#useTimer'), atlas)).toBe(
      'useTimer, hook, used by App, uses 0',
    );
  });
});
