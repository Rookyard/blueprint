import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'styles/shop.less': `@import 'looks.less';

// One tea on the shelf.
.card {
  .raised(2px);
  color: @ink;
  &-title { font-weight: 600; }
  &:hover { color: @line; }
}
`,
    'styles/looks.less': `// Colors
@ink: #222;
@line: #ddd;

.raised(@by: 1px) {
  box-shadow: 0 @by 4px @line;
}
`,
  },
  boxes: {
    'styles/shop.less#.card': { kind: 'style', doc: 'One tea on the shelf.' },
    'styles/looks.less#$': { kind: 'value', name: 'Variables' },
    'styles/looks.less#.raised': { kind: 'function', params: [{ name: '@by', optional: true }] },
  },
  wires: [
    'styles/shop.less uses styles/looks.less',
    'styles/shop.less#.card calls styles/looks.less#.raised',
    'styles/shop.less#.card uses styles/looks.less#$',
    'styles/looks.less#.raised uses styles/looks.less#$',
  ],
  edit: { path: 'styles/shop.less', from: 'font-weight: 600', to: 'font-weight: 700', touched: ['.card'] },
  half: { path: 'styles/shop.less', from: '&:hover { color: @line; }', to: '&:hover { color: @line;' },
  parts: {
    id: 'styles/shop.less#.card',
    are: [
      'markup: In ink',
      'step: Look like raised',
      'markup: Its title: bold',
      'markup: When pointed at: in line',
    ],
  },
  many: (i, others) => ({
    path: `styles/part${i % 40}/file${i}.less`,
    text: `${others.map((n) => `@import '../part${n % 40}/file${n}.less';`).join('\n')}
@space${i}: 4px;
.look${i}(@count) { padding: @count + 1; }
.thing${i} { ${others.map((n) => `.look${n}(2px);`).join(' ')} &:hover { margin: @space${i}; } }
`,
  }),
};
