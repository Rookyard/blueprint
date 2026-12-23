import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'css/shop.css': `@import './tokens.css';

/* One tea on the shelf. */
.card {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  border: 1px solid var(--line);
  border-radius: 8px;
}
.card:hover {
  box-shadow: 0 2px 6px var(--shade);
}
.card__title {
  font-size: 18px;
  font-weight: 600;
}
@media (max-width: 600px) {
  .card {
    grid-template-columns: 1fr;
  }
}

.spinner {
  animation: turn 1s linear infinite;
}
@keyframes turn {
  to { rotate: 360deg; }
}
`,
    'css/tokens.css': `:root {
  --line: #ddd;
  --shade: rgb(0 0 0 / 20%);
}
`,
  },
  boxes: {
    'css/shop.css#.card': { kind: 'style', name: '.card', doc: 'One tea on the shelf.' },
    'css/shop.css#.spinner': { kind: 'style' },
    'css/shop.css#@turn': { kind: 'style', name: '@keyframes turn' },
    'css/tokens.css#:root': { kind: 'value' },
  },
  wires: [
    'css/shop.css uses css/tokens.css',
    'css/shop.css#.card uses css/tokens.css#:root',
    'css/shop.css#.spinner uses css/shop.css#@turn',
  ],
  edit: { path: 'css/shop.css', from: 'font-size: 18px', to: 'font-size: 20px', touched: ['.card'] },
  half: { path: 'css/shop.css', from: 'font-weight: 600;\n}', to: 'font-weight: 600;' },
  parts: {
    id: 'css/shop.css#.card',
    are: [
      'markup: A grid, 3 beside each other, 1 on small screens, with a border and round corners',
      'markup: When pointed at: a shadow',
      'markup: Its title: letters of 18 px, bold',
      'choice: On screens up to 600 px wide',
    ],
  },
  many: (i, others) => ({
    path: `styles/part${i % 40}/file${i}.css`,
    text: `${others.map((n) => `@import '../part${n % 40}/file${n}.css';`).join('\n')}
:root { --space-${i}: 4px; }
.thing${i} { display: flex; padding: var(--space-${others[0] ?? i}); order: calc(count + 1); }
.thing${i}:hover { color: red; }
.thing${i}__title { font-size: 12px; }
.other${i} { margin: var(--space-${i}); }
`,
  }),
};
