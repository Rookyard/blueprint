import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'pubspec.yaml': 'name: tea\n',
    'lib/main.dart': `import 'package:tea/shelf.dart';

void main() {
  final shelf = Shelf();
  shelf.add(3);
  print(shelf.total);
}
`,
    'lib/shelf.dart': `/// Where the teas stand. There can be many.
class Shelf {
  final List<int> tins = [];

  /// Puts one more on it.
  void add(int tin, {bool first = false}) {
    if (tin == 0) {
      return;
    }
    tins.add(tin);
  }

  int get total => _sum(tins);
}

int _sum(List<int> all) => all.fold(0, (a, b) => a + b);
`,
  },
  boxes: {
    'lib/main.dart#main': { kind: 'function', exported: true },
    'lib/shelf.dart#Shelf': { kind: 'class', doc: 'Where the teas stand.', exported: true },
    'lib/shelf.dart#Shelf.add': {
      kind: 'method',
      doc: 'Puts one more on it.',
      params: [
        { name: 'tin', type: 'int' },
        { name: 'first', type: 'bool', optional: true },
      ],
      returns: 'void',
      parentId: 'lib/shelf.dart#Shelf',
    },
    'lib/shelf.dart#Shelf.total': { kind: 'method', returns: 'int', signature: 'int get total' },
    'lib/shelf.dart#_sum': { kind: 'function', exported: false },
  },
  wires: [
    'lib/main.dart#main calls lib/shelf.dart#Shelf.add',
    'lib/main.dart#main creates lib/shelf.dart#Shelf',
    'lib/main.dart#main uses lib/shelf.dart#Shelf.total',
    'lib/shelf.dart#Shelf.total calls lib/shelf.dart#_sum',
  ],
  edit: { path: 'lib/shelf.dart', from: 'tin == 0', to: 'tin < 2', touched: ['Shelf.add'] },
  half: { path: 'lib/shelf.dart', from: 'if (tin == 0) {', to: 'if (tin == {' },
  parts: {
    id: 'lib/shelf.dart#Shelf.add',
    are: ['input: Take tin and first', 'check: Stop if tin is 0', 'step: Add tin to tins'],
  },
  many: (i, others) => ({
    path: `lib/part${i % 40}/file${i}.dart`,
    text: `import 'package:flutter/material.dart';
${others.map((n) => `import 'package:tea/part${n % 40}/file${n}.dart';`).join('\n')}

/// Thing number ${i}.
class Thing${i} {
  Thing${i}({required this.id, this.count = 0});
  final String id;
  int count;
  int grow(int by) {
    count += by;
    return _check();
  }
  int _check() => count > 3 ? 0 : count;
}

Thing${i} make${i}(int count) {
  final own = Thing${i}(id: 'a', count: count);
  final seen = <String, int>{};
  ${others.map((n) => `final t${n} = make${n}(count + 1);\n  seen[t${n}.id] = t${n}.count;`).join('\n  ')}
  for (final value in seen.values) {
    print('$value \${own.grow(value)}');
  }
  return own;
}

class Row${i} extends StatelessWidget {
  const Row${i}({super.key, required this.thing});
  final Thing${i} thing;
  @override
  Widget build(BuildContext context) => Column(children: [Text(thing.id), Text('\${thing.count}')]);
}
`,
  }),
};
