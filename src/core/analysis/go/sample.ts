import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'go.mod': 'module example.com/tea\n',
    'main.go':
      'package main\n\nimport "example.com/tea/shelf"\n\nfunc main() {\n\ts := shelf.Shelf{}\n\ts.Add(3)\n}\n',
    'shelf/shelf.go': `package shelf

// Shelf is where the teas stand. There can be many.
type Shelf struct{ count int }

// Add puts more on it.
func (s *Shelf) Add(tins int) {
	if tins == 0 {
		return
	}
	s.count = most() + tins
}

func most() int { return 20 }
`,
  },
  boxes: {
    'main.go#main': { kind: 'function' },
    'shelf/shelf.go#Shelf': { kind: 'class', doc: 'Shelf is where the teas stand.' },
    'shelf/shelf.go#Shelf.Add': { kind: 'method', name: 'Add', parentId: 'shelf/shelf.go#Shelf' },
    'shelf/shelf.go#most': { kind: 'function', returns: 'int' },
  },
  wires: [
    'main.go#main calls shelf/shelf.go#Shelf.Add',
    'main.go#main creates shelf/shelf.go#Shelf',
    'shelf/shelf.go#Shelf.Add calls shelf/shelf.go#most',
  ],
  edit: { path: 'shelf/shelf.go', from: 'return 20', to: 'return 30', touched: ['most'] },
  half: { path: 'shelf/shelf.go', from: 'if tins == 0 {', to: 'if tins == (' },
  parts: {
    id: 'shelf/shelf.go#Shelf.Add',
    are: ['input: Take tins', 'check: Stop if tins is 0', 'step: Set count'],
  },
  many: (i, others) => ({
    path: `part${i}/file.go`,
    text: `package part${i}

import (
${others.map((n) => `\t"example.com/tea/part${n}"`).join('\n')}
)

type Thing struct{ count int }

func (t *Thing) Grow(by int) int { t.count += by; return t.check() }
func (t *Thing) check() int { return t.count }

func Make(count int) *Thing {
	own := &Thing{count: count}
	${others.map((n) => `part${n}.Make(count + 1)`).join('\n\t')}
	own.Grow(count)
	return own
}
`,
  }),
};
