import type { Sample } from '../sample';

const sampleIn = (end: string, isTyped: boolean): Sample => {
  const of = (type: string) => (isTyped ? `: ${type}` : '');
  return {
    files: {
      [`main.${end}`]: `import { Shelf } from './shelf';\n\nexport function start() {\n  const shelf = new Shelf();\n  shelf.add(3);\n}\n`,
      [`shelf.${end}`]: `/** Where the teas stand. There can be many. */
export class Shelf {
  count = 0;

  /** Puts more on it. */
  add(tins${of('number')}) {
    if (tins === 0) {
      return;
    }
    this.count = most() + tins;
  }
}

function most()${of('number')} {
  return 20;
}
`,
    },
    boxes: {
      [`main.${end}#start`]: { kind: 'function', exported: true },
      [`shelf.${end}#Shelf`]: { kind: 'class', doc: 'Where the teas stand.' },
      [`shelf.${end}#Shelf.add`]: { kind: 'method', name: 'add', parentId: `shelf.${end}#Shelf` },
      [`shelf.${end}#most`]: { kind: 'function', exported: false },
    },
    wires: [
      `main.${end}#start calls shelf.${end}#Shelf.add`,
      `main.${end}#start creates shelf.${end}#Shelf`,
      `shelf.${end}#Shelf.add calls shelf.${end}#most`,
    ],
    edit: { path: `shelf.${end}`, from: 'return 20', to: 'return 30', touched: ['most'] },
    half: { path: `shelf.${end}`, from: 'if (tins === 0) {', to: 'if (tins === (' },
    parts: {
      id: `shelf.${end}#Shelf.add`,
      are: ['input: Take tins', 'check: Stop if tins is 0', 'step: Set count'],
    },
    many: (i, others) => ({
      path: `src/part${i % 40}/file${i}.${end}`,
      text: `${others.map((n) => `import { make${n} } from '../part${n % 40}/file${n}';`).join('\n')}
export class Thing${i} {
  count = 0;
  grow(by${of('number')}) { this.count += by; return this.check(); }
  check() { return this.count; }
}
export function make${i}(count${of('number')})${of(`Thing${i}`)} {
  const own = new Thing${i}();
  ${others.map((n) => `make${n}(count + 1);`).join('\n  ')}
  own.grow(count);
  return own;
}
`,
    }),
  };
};
export const samples = { typescript: sampleIn('ts', true), javascript: sampleIn('js', false) };
