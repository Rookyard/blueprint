import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'main.c': `#include <stdio.h>
#include "shelf.h"

int main(void)
{
	struct shelf shelf = { 0 };
	shelf_add(&shelf, 3);
	printf("%d\\n", shelf.count);
	return 0;
}
`,
    'shelf.h': `#ifndef SHELF_H
#define SHELF_H
/* Where the teas stand. There can be many. */
struct shelf { int count; };
int shelf_add(struct shelf *shelf, int tins);
#endif
`,
    'shelf.c': `#include "shelf.h"

static int most(void) { return 20; }

/* Puts more on it. */
int shelf_add(struct shelf *shelf, int tins)
{
	if (shelf->count > most())
		return 0;
	shelf->count += tins;
	return shelf->count;
}
`,
  },
  boxes: {
    'main.c#main': { kind: 'function' },
    'shelf.h#shelf': { kind: 'class', doc: 'Where the teas stand.', signature: 'struct shelf' },
    'shelf.c#most': { kind: 'function', exported: false },
    'shelf.c#shelf_add': {
      kind: 'function',
      doc: 'Puts more on it.',
      returns: 'int',
      params: [
        { name: 'shelf', type: 'struct shelf *' },
        { name: 'tins', type: 'int' },
      ],
      signature: 'int shelf_add(struct shelf *shelf, int tins)',
    },
  },
  wires: ['main.c#main calls shelf.c#shelf_add', 'shelf.c#shelf_add calls shelf.c#most'],
  edit: { path: 'shelf.c', from: 'return 20', to: 'return 30', touched: ['most'] },
  half: { path: 'shelf.c', from: 'if (shelf->count > most())', to: 'if (shelf->count > (' },
  parts: {
    id: 'shelf.c#shelf_add',
    are: [
      'input: Take shelf and tins',
      'check: Give back 0 if shelf count is more than most',
      'step: Add tins to shelf count',
      'output: Give back shelf count',
    ],
  },
  many: (i, others) => ({
    path: `src/part${i % 40}/file${i}.${i % 2 ? 'c' : 'h'}`,
    text:
      i % 2 === 0
        ? `#pragma once\n#include <stddef.h>\n/* Thing number ${i}. */\nstruct thing${i} { int count; const char *id; int (*grow)(struct thing${i} *self, int by); };\nstruct thing${i} *make${i + 1}(int count);\nstatic inline int half${i}(int of) { return of / 2; }\n`
        : `#include "file${i - 1}.h"\n#include <stdio.h>\n${others.map((n) => `#include "../part${(n - (n % 2)) % 40}/file${n - (n % 2)}.h"`).join('\n')}
static int grow(struct thing${i - 1} *self, int by) { self->count += by; return half${i - 1}(self->count); }
static struct thing${i - 1} own = { .count = 1, .grow = grow };
struct thing${i - 1} *make${i}(int count)
{
	if (count > 3)
		return NULL;
	${others.map((n) => `make${n - (n % 2) + 1}(count + 1);`).join('\n\t')}
	for (int i = 0; i < count; i++)
		printf("%d\\n", own.grow(&own, i));
	return &own;
}
`,
  }),
};
