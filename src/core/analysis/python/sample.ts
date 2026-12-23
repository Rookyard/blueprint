import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'main.py': 'from shelf import Shelf\n\ndef main():\n    shelf = Shelf()\n    shelf.add(3)\n',
    'shelf.py': `class Shelf:
    """Where the teas stand. There can be many."""
    def add(self, tins):
        """Puts more on it."""
        if tins == 0:
            return
        self.count = most() + tins


def most():
    return 20
`,
  },
  boxes: {
    'main.py#main': { kind: 'function' },
    'shelf.py#Shelf': { kind: 'class', doc: 'Where the teas stand.' },
    'shelf.py#Shelf.add': {
      kind: 'method',
      name: 'add',
      parentId: 'shelf.py#Shelf',
      doc: 'Puts more on it.',
    },
    'shelf.py#most': { kind: 'function' },
  },
  wires: [
    'main.py#main calls shelf.py#Shelf.add',
    'main.py#main creates shelf.py#Shelf',
    'shelf.py#Shelf.add calls shelf.py#most',
  ],
  edit: { path: 'shelf.py', from: 'return 20', to: 'return 30', touched: ['most'] },
  half: { path: 'shelf.py', from: 'if tins == 0:', to: 'if tins == (' },
  parts: {
    id: 'shelf.py#Shelf.add',
    are: ['input: Take tins', 'check: Stop if tins is 0', 'step: Set count'],
  },
  many: (i, others) => ({
    path: `part${i % 40}/file${i}.py`,
    text: `${others.map((n) => `from part${n % 40}.file${n} import make${n}`).join('\n')}

class Thing${i}:
    def grow(self, by):
        self.count += by
        return self.check()
    def check(self):
        return self.count > 3

def make${i}(count):
    own = Thing${i}()
    ${others.map((n) => `make${n}(count + 1)`).join('\n    ')}
    return own.grow(count)
`,
  }),
};
