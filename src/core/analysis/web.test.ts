/** Pages, styles and the scripts that use both. The checklist has the rest. */
import { describe, expect, it } from 'vitest';
import { readProject, wiresOf } from './testing';
import { touchedIn } from './touched';

const site = {
  'index.html': `<!doctype html>
<html><head><title>Tea</title>
<link rel="stylesheet" href="/css/main.css?v=2">
<link rel="stylesheet" href="https://fonts.example/a.css"></head>
<body class="home">
<nav id="menu" class="menu"><a href="/shop/">Shop</a><a href="mailto:a@b.c">Mail</a><a href="#cart">Cart</a></nav>
<ul id="cart" class="cart"></ul>
<button id="open" class="button button--big" onclick="return toggle(event)">Open</button>
<script type="module" src="js/main.js"></script>
<script src="js/old.js"></script>
</body></html>`,
  'shop/index.html': `<html><link rel="stylesheet" href="../css/main.css"><div class="cart shelf"></div></html>`,
  'css/main.css': `:root { --ink: #222; }
[data-theme='dark'] { --ink: #eee; }
body { color: var(--ink); margin: 0; }
.menu { position: sticky; }
.menu.open { display: block; }
.button { border: 1px solid var(--ink); }
.button--big { font-size: 20px; }
.dark .cart { color: white; }
.cart { display: grid; }
.cart .row { display: flex; }
@media print { .menu, .cart { display: none; } }
`,
  'js/main.js': `import { rows } from './rows.js';
const cart = document.getElementById('cart');
export function draw(teas) {
  cart.innerHTML = teas.map((tea) => \`<li class="row \${tea.kind}">\${tea.name}</li>\`).join('');
  document.querySelector('.menu').classList.toggle('open', teas.length > 0);
  rows(cart);
}
document.querySelector('#open').addEventListener('click', () => draw([]));
`,
  'js/rows.js': `export function rows(list) { return list.querySelectorAll('.row'); }\n`,
  'js/old.js': `function toggle(event) { event.target.className = 'button open'; }\n`,
};

describe('a small site', () => {
  it('ties the page, its styles and its scripts together', async () => {
    expect(await wiresOf(site)).toEqual([
      'css/main.css#.button uses css/main.css#:root',
      'css/main.css#body uses css/main.css#:root',
      'index.html calls js/old.js#toggle',
      'index.html uses css/main.css',
      'index.html uses css/main.css#.button',
      'index.html uses css/main.css#.cart',
      'index.html uses css/main.css#.menu',
      'index.html uses js/main.js',
      'index.html uses js/old.js',
      'index.html uses shop/index.html',
      'js/main.js calls js/main.js#draw',
      'js/main.js uses index.html#open',
      'js/main.js#cart uses index.html#cart',
      'js/main.js#draw calls js/rows.js#rows',
      'js/main.js#draw uses css/main.css#.cart',
      'js/main.js#draw uses css/main.css#.menu',
      'js/main.js#draw uses index.html#.menu',
      'js/main.js#draw uses js/main.js#cart',
      'js/old.js#toggle uses css/main.css#.button',
      'js/old.js#toggle uses css/main.css#.menu',
      'shop/index.html uses css/main.css',
      'shop/index.html uses css/main.css#.cart',
    ]);
  });
  it('has a box for a group of rules, and for an element only while something leads to it', async () => {
    const project = readProject(site);
    expect((await project.boxes()).filter((box) => /css|html/.test(box)).sort()).toEqual(
      [
        'value css/main.css#:root',
        "value css/main.css#[data-theme='dark']",
        'style css/main.css#body',
        'style css/main.css#.menu',
        'style css/main.css#.button',
        'style css/main.css#.cart',
        'style css/main.css#@media print',
        'component index.html#.menu',
        'component index.html#cart',
        'component index.html#open',
      ].sort(),
    );
    await project.write({ 'js/main.js': 'export function draw() {}\n' });
    const graph = await project.service.get();
    expect(graph.files['index.html']?.symbols).toEqual([]);
    expect(Object.keys(graph.symbols).filter((id) => id.startsWith('index.html'))).toEqual(['index.html']);
    expect(graph.symbols['index.html']?.doc).toBe('Tea');
    await project.write({ 'js/main.js': site['js/main.js'] });
    expect((await project.service.get()).files['index.html']?.symbols).toHaveLength(3);
  });
  it('notices when a rule moves to another file', async () => {
    const project = readProject(site);
    await project.wires();
    await project.write({
      'css/main.css': `@import 'cart.css';\n${site['css/main.css'].replace(/^.*\.cart.*\n/gm, '')}`,
      'css/cart.css': '.cart { display: grid; }\n.cart .row { color: red; }\n',
    });
    const wires = await project.wires();
    expect(wires).toContain('js/main.js#draw uses css/cart.css#.cart');
    expect(wires).toContain('shop/index.html uses css/cart.css#.cart');
    expect(wires.filter((wire) => wire.includes('css/main.css#.cart'))).toEqual([]);
  });
  it('goes from a class to its rule, and back to everyone who uses it', async () => {
    const { service } = readProject(site);
    const line = (path: keyof typeof site, words: string) => {
      const before = site[path].slice(0, site[path].indexOf(words)).split('\n');
      return [before.length, before[before.length - 1]?.length ?? 0] as const;
    };
    const [rule] = await service.definition('index.html', ...line('index.html', 'button--big'));
    expect(rule).toMatchObject({ path: 'css/main.css', range: { start: { line: 7 } } });
    const row = await service.hover('js/main.js', ...line('js/main.js', 'row $'));
    expect(row).toMatchObject({ code: '.cart .row { display: flex; }', codePath: 'css/main.css' });
    const uses = await service.references('css/main.css', ...line('css/main.css', '.row'));
    expect(uses.map(({ path, range }) => `${path}:${range.start.line}`)).toEqual([
      'css/main.css:10',
      'js/main.js:4',
    ]);
    const element = await service.references('index.html', ...line('index.html', 'cart" class'));
    expect(element.map(({ path }) => path)).toEqual(['index.html', 'js/main.js']);
  });
  it('draws no wire to `.open` when several things can be open', async () => {
    const files = {
      'a.html': '<link rel="stylesheet" href="a.css"><p id="a" class="menu"></p><script src="a.js"></script>',
      'a.css': '.menu { margin: 0; }\n.menu.open { top: 0; }\n.card { margin: 0; }\n.card.open { top: 0; }\n',
      'a.js': "function open() { a.classList.add('open'); }\n",
    };
    const project = readProject(files);
    expect((await project.wires()).filter((wire) => wire.startsWith('a.js'))).toEqual([]);
    expect(await project.service.definition('a.js', 1, 36)).toMatchObject([{ path: 'a.css' }]);
    await project.write({ 'a.css': files['a.css'].replace('.card.open', '.card.wide') });
    expect(await project.wires()).toContain('a.js#open uses a.css#.menu');
  });
  it('says which pieces of a page a change touched', async () => {
    const before = '<section id="teas"><h2>Teas</h2></section>\n<form id="order"><input></form>\n';
    const after = before.replace('<input>', '<input><button>Go</button>');
    expect((await touchedIn('a.html', before, after)).map((one) => one.name)).toEqual(['#order']);
  });
});

describe('styles in components', () => {
  it('follows CSS modules for sure, and plain classes to what a file imports', async () => {
    const wires = await wiresOf({
      'src/Cart.tsx': `import css from './Cart.module.css';
import './cart.css';
export function Cart({ open }) {
  return <ul className={clsx(css.list, open && css['is-open'], css.missing)}>
    <li className={open ? 'row wide' : 'row'}>{size === 'total' && 'total'}</li>
    <li className={\`row-\${size} total\`} />
  </ul>;
}`,
      'src/Cart.module.css': '.list { composes: base from "./base.module.css"; }\n.is-open { color: red; }\n',
      'src/base.module.css': '.base { margin: 0; }\n.row { color: red; }\n',
      'src/cart.css': '.row { display: flex; }\n.total { font-weight: 700; }\n',
      'src/far.css': '.total { color: blue; }\n',
    });
    expect(wires).toEqual([
      'src/Cart.module.css#.list extends src/base.module.css#.base',
      'src/Cart.tsx#Cart uses src/Cart.module.css#.is-open',
      'src/Cart.tsx#Cart uses src/Cart.module.css#.list',
      'src/Cart.tsx#Cart uses src/cart.css#.row',
      'src/Cart.tsx#Cart uses src/cart.css#.total',
    ]);
  });
  it('is only likely by name alone, and silent when several fit or none does', async () => {
    const wires = await wiresOf({
      'src/App.jsx': `export const App = () => <main className="flex mt-4 shell card twice" />;\n`,
      'src/main.jsx': `import './global.css';\nimport { App } from './App';\nrender(<App />);\n`,
      'src/global.css': '.shell { margin: 0; }\n',
      'src/other.css': '.card { margin: 0; }\n.twice { margin: 0; }\n',
      'src/third.css': '.twice { margin: 0; }\n',
    });
    expect(wires.filter((wire) => wire.includes('css'))).toEqual([
      'src/App.jsx#App uses src/global.css#.shell ?',
      'src/App.jsx#App uses src/other.css#.card ?',
      'src/main.jsx uses src/global.css',
    ]);
  });
  it('reads the markup of Vue and Svelte files, whose own rules are a part of them', async () => {
    const files = {
      'src/Card.vue': `<template>
  <div class="card shell" :class="{ open: isOpen, 'is-new': fresh }"><Tin class="tin" /></div>
</template>
<script setup>
import Tin from './Tin.vue';
import './look.css';
</script>
<style lang="scss" scoped>
.card { .tin { color: var(--ink); } }
</style>
`,
      'src/Tin.vue': '<template><i>tin</i></template>\n',
      'src/Row.svelte': `<script>export let open;</script>
<li class="row {open ? 'open' : ''}" class:shell={open}>a</li>
<style>.row { color: red; }</style>
`,
      'src/look.css':
        ':root { --ink: #111; }\n.shell { margin: 0; }\n.open { color: red; }\n.is-new { color: red; }\n',
    };
    expect(await wiresOf(files)).toEqual([
      'src/Card.vue#Card renders src/Tin.vue#Tin',
      'src/Card.vue#Card uses src/look.css#.is-new',
      'src/Card.vue#Card uses src/look.css#.open',
      'src/Card.vue#Card uses src/look.css#.shell',
      'src/Card.vue#Card uses src/look.css#:root',
      'src/Row.svelte#Row uses src/look.css#.open',
      'src/Row.svelte#Row uses src/look.css#.shell',
    ]);
    const { service } = readProject(files);
    expect(await service.definition('src/Card.vue', 2, 15)).toEqual([
      { path: 'src/Card.vue', range: { start: { line: 9, column: 0 }, end: { line: 9, column: 5 } } },
    ]);
  });
});

describe('taking markup apart', () => {
  const told = async (path: string, text: string) => {
    const name = path.replace(/\.\w+$/, '');
    const parts = await readProject({ [path]: text }).service.parts(`${path}#${name}`);
    const say = (list: typeof parts, deep = 0): string[] =>
      list.flatMap((part) => [`${'  '.repeat(deep)}${part.label}`, ...say(part.children, deep + 1)]);
    return say(parts);
  };
  it('tells a Vue template', async () => {
    expect(
      await told(
        'Shelf.vue',
        `<script setup>
const teas = ref([]);
</script>
<template>
  <section>
    <h2>Our teas</h2>
    <p v-if="teas.length === 0">Nothing here</p>
    <ul v-else><TeaTin v-for="tea in teas" :key="tea.id" :tea="tea" /></ul>
    <button @click="add()">Add one</button>
  </section>
</template>
`,
      ),
    ).toEqual([
      'Remember teas',
      'Show a heading "Our teas", "Nothing here", a tea tin for each tea and a button "Add one"',
      '  Show a heading "Our teas"',
      '  If there are no teas, show "Nothing here"',
      '  If there are teas, show a list',
      '    For each tea, show the tea tin',
      '  Show a button "Add one"',
    ]);
  });
  it('tells the blocks of a Svelte file', async () => {
    expect(
      await told(
        'Shelf.svelte',
        `<script>let teas = [];</script>
<h2>Our teas</h2>
{#if teas.length > 0}
  <ul>{#each teas as tea, i (tea.id)}<li>{tea.name}</li>{/each}</ul>
{:else}
  <p>Nothing here</p>
{/if}
`,
      ),
    ).toEqual([
      'Start with no teas',
      'Show a heading "Our teas", a tea name for each tea and "Nothing here"',
      '  Show a heading "Our teas"',
      '  If there are teas',
      '    For each tea',
      '      Show the tea name',
      '  If there are no teas',
      '    Show "Nothing here"',
    ]);
  });
});

describe('templates on a server', () => {
  it('finds styles through a layout, and what a template puts in is no name', async () => {
    const wires = await wiresOf({
      'app/templates/base.html': `<html><link rel="stylesheet" href="{{ url_for('static', filename='css/app.css') }}">{% block body %}{% endblock %}</html>`,
      'app/templates/cart.html': `{% extends "base.html" %}{% include "parts/row.html" %}<p class="total total-{{ size }} {% if open %}open{% endif %}"></p>`,
      'app/templates/parts/row.html': '<li class="row">a</li>',
      'app/static/css/app.css':
        '.total { color: red; }\n.row { color: red; }\n.total-big { color: red; }\n.open { color: red; }\n',
    });
    expect(wires).toEqual([
      'app/templates/base.html uses app/static/css/app.css',
      'app/templates/cart.html extends app/templates/base.html',
      'app/templates/cart.html renders app/templates/parts/row.html',
      'app/templates/cart.html uses app/static/css/app.css#.open',
      'app/templates/cart.html uses app/static/css/app.css#.total',
      'app/templates/parts/row.html uses app/static/css/app.css#.row',
    ]);
  });
  it('keeps the functions of one page out of another', async () => {
    const page = (n: number) =>
      `<button onclick="go()">a</button><script>function go() { return ${n}; }</script>`;
    expect(await wiresOf({ 'a.html': page(1), 'b.html': page(2) })).toEqual([
      'a.html calls a.html#go',
      'b.html calls b.html#go',
    ]);
  });
});
