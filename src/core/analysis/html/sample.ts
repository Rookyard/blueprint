import type { Sample } from '../sample';

const page = `<!doctype html>
<html lang="en">
<head>
  <title>Tea shop</title>
  <link rel="stylesheet" href="css/shop.css">
</head>
<body>
  <header class="top"><h1>Teas</h1> <a href="about.html">About</a></header>
  <section id="shelf" class="shelf">
    <h2>On the shelf</h2>
    <ul></ul>
  </section>
  <form id="order">
    <label>How many <input name="count" type="number"></label>
    <button onclick="save()">Order</button>
  </form>
  <script>
    /** Keeps the order. */
    function save() {
      const form = document.getElementById('order');
      if (!form) return;
      show(form);
    }
  </script>
  <script src="js/shelf.js"></script>
</body>
</html>
`;

export const sample: Sample = {
  files: {
    'index.html': page,
    'about.html': '<!doctype html>\n<title>About us</title>\n<p>We sell tea.</p>\n',
    'css/shop.css': '.shelf { display: grid; }\n',
    'js/shelf.js': `function show(form) {
  document.querySelector('#shelf').classList.add('shelf');
  return form;
}
`,
  },
  boxes: {
    'index.html#save': { kind: 'function', doc: 'Keeps the order.' },
    'index.html#order': { kind: 'component', name: '#order' },
    'index.html#shelf': { kind: 'component', name: '#shelf', doc: 'The section "On the shelf"' },
    'css/shop.css#.shelf': { kind: 'style', name: '.shelf' },
    'js/shelf.js#show': { kind: 'function' },
  },
  wires: [
    'index.html calls index.html#save',
    'index.html uses about.html',
    'index.html uses css/shop.css',
    'index.html uses css/shop.css#.shelf',
    'index.html uses js/shelf.js',
    'index.html#save calls js/shelf.js#show',
    'index.html#save uses index.html#order',
    'js/shelf.js#show uses css/shop.css#.shelf',
    'js/shelf.js#show uses index.html#shelf',
  ],
  edit: { path: 'index.html', from: 'show(form);', to: 'return show(form);', touched: ['save'] },
  half: { path: 'index.html', from: 'show(form);', to: 'show(form' },
  parts: {
    id: 'index.html',
    are: [
      'input: Load shop.css and shelf.js',
      'markup: Show the header',
      'markup: Show the section "On the shelf"',
      'markup: Show the form "order"',
      'member: Keeps the order',
    ],
  },
  many: (i, others) => ({
    path: `site/part${i % 40}/page${i}.html`,
    text: `<!doctype html>
<title>Page ${i}</title>
<section id="main${i}" class="box${i}"><h2>Number ${i}</h2>
${others.map((n) => `<a class="link" href="../part${n % 40}/page${n}.html">${n}</a>`).join('\n')}
<button onclick="grow${i}(1)">More</button></section>
<script>
function grow${i}(count) { document.getElementById('main${i}').hidden = count + 1 > 2; }
</script>
`,
  }),
};
