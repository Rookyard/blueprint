import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'src/tea/Main.java':
      'package tea;\n\npublic class Main {\n    public static void main(String[] args) {\n        Shelf shelf = new Shelf();\n        shelf.add(3);\n    }\n}\n',
    'src/tea/Shelf.java': `package tea;

/** Where the teas stand. There can be many. */
public class Shelf {
    private int count;

    /** Puts more on it. */
    public void add(int tins) {
        if (tins == 0) {
            return;
        }
        count = most() + tins;
    }

    static int most() {
        return 20;
    }
}
`,
  },
  boxes: {
    'src/tea/Main.java#Main': { kind: 'class' },
    'src/tea/Main.java#Main.main': { kind: 'method' },
    'src/tea/Shelf.java#Shelf': { kind: 'class', doc: 'Where the teas stand.' },
    'src/tea/Shelf.java#Shelf.add': { kind: 'method', name: 'add', parentId: 'src/tea/Shelf.java#Shelf' },
    'src/tea/Shelf.java#Shelf.most': { kind: 'method', returns: 'int' },
  },
  wires: [
    'src/tea/Main.java#Main.main calls src/tea/Shelf.java#Shelf.add',
    'src/tea/Main.java#Main.main creates src/tea/Shelf.java#Shelf',
    'src/tea/Shelf.java#Shelf.add calls src/tea/Shelf.java#Shelf.most',
  ],
  edit: { path: 'src/tea/Shelf.java', from: 'return 20', to: 'return 30', touched: ['Shelf.most'] },
  half: { path: 'src/tea/Shelf.java', from: 'if (tins == 0) {', to: 'if (tins == (' },
  parts: {
    id: 'src/tea/Shelf.java#Shelf.add',
    are: ['input: Take tins', 'check: Stop if tins is 0', 'step: Set count'],
  },
  many: (i, others) => ({
    path: `src/part${i % 40}/Thing${i}.java`,
    text: `package part${i % 40};

${others.map((n) => `import part${n % 40}.Thing${n};`).join('\n')}

public class Thing${i} {
    private int count;
    public int grow(int by) { count += by; return check(); }
    private int check() { return count; }
    public static Thing${i} make(int count) {
        Thing${i} own = new Thing${i}();
        ${others.map((n) => `Thing${n}.make(count + 1);`).join('\n        ')}
        own.grow(count);
        return own;
    }
}
`,
  }),
};
