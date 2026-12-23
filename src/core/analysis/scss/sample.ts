import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'styles/shop.scss': `@use 'looks' as *;

// One tea on the shelf.
.card {
  @include raised(2px);
  padding: rem(16);
  color: $ink;

  &__title { font-weight: 600; }
  &:hover { @extend %lifted; }
}
`,
    'styles/_looks.scss': `// Colors
$ink: #222;
$line: #ddd;

/// Lifts something off the page.
@mixin raised($by: 1px) {
  box-shadow: 0 $by 4px $line;
}
@function rem($px) {
  @return math.div($px, 16) * 1rem;
}
%lifted { translate: 0 -1px; }
`,
  },
  boxes: {
    'styles/shop.scss#.card': { kind: 'style', doc: 'One tea on the shelf.' },
    'styles/_looks.scss#$': { kind: 'value', name: 'Variables', doc: 'Colors' },
    'styles/_looks.scss#raised': {
      kind: 'function',
      doc: 'Lifts something off the page.',
      params: [{ name: '$by', optional: true }],
      signature: '@mixin raised($by: 1px)',
    },
    'styles/_looks.scss#rem': { kind: 'function', params: [{ name: '$px' }] },
    'styles/_looks.scss#%lifted': { kind: 'style' },
  },
  wires: [
    'styles/shop.scss uses styles/_looks.scss',
    'styles/shop.scss#.card calls styles/_looks.scss#raised',
    'styles/shop.scss#.card calls styles/_looks.scss#rem',
    'styles/shop.scss#.card extends styles/_looks.scss#%lifted',
    'styles/shop.scss#.card uses styles/_looks.scss#$',
    'styles/_looks.scss#raised uses styles/_looks.scss#$',
  ],
  edit: { path: 'styles/shop.scss', from: 'rem(16)', to: 'rem(20)', touched: ['.card'] },
  half: { path: 'styles/shop.scss', from: '&:hover { @extend %lifted; }', to: '&:hover { @extend' },
  parts: {
    id: 'styles/shop.scss#.card',
    are: [
      'markup: In ink',
      'step: Look like raised',
      'markup: Its title: bold',
      'markup: When pointed at: look like lifted',
    ],
  },
  many: (i, others) => ({
    path: `styles/part${i % 40}/file${i}.scss`,
    text: `${others.map((n) => `@use '../part${n % 40}/file${n}';`).join('\n')}
$space${i}: 4px;
@mixin look${i}($count) { padding: $count + 1; }
.thing${i} { ${others.map((n) => `@include file${n}.look${n}(2px);`).join(' ')} &:hover { margin: $space${i}; } }
`,
  }),
};
