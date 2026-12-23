import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'main.cpp': `#include <iostream>
#include "shelf.h"

int main() {
  auto shelf = std::make_unique<shop::Shelf>(2);
  shelf->add(3);
  std::cout << shelf->count();
  return 0;
}
`,
    'shelf.h': `#pragma once
#include <vector>

namespace shop {
/** Where the teas stand. There can be many. */
class Shelf {
 public:
  explicit Shelf(int most);
  int add(int tins, bool isNew = false);
  int count() const { return count_; }

 private:
  int most_;
  int count_ = 0;
};
}  // namespace shop
`,
    'shelf.cpp': `#include "shelf.h"

namespace shop {
namespace {
int half(int of) { return of / 2; }
}  // namespace

Shelf::Shelf(int most) : most_(most) {}

/// Puts more on it.
int Shelf::add(int tins, bool isNew) {
  if (count_ + half(tins) > most_) return 0;
  count_ += tins;
  return count();
}
}  // namespace shop
`,
  },
  boxes: {
    'main.cpp#main': { kind: 'function' },
    'shelf.h#shop.Shelf': { kind: 'class', doc: 'Where the teas stand.', signature: 'class Shelf' },
    'shelf.h#shop.Shelf.count': { kind: 'method', parentId: 'shelf.h#shop.Shelf' },
    'shelf.cpp#shop.half': { kind: 'function', exported: false },
    'shelf.cpp#shop.Shelf.Shelf': { kind: 'method', name: 'Shelf::Shelf' },
    'shelf.cpp#shop.Shelf.add': {
      kind: 'method',
      name: 'Shelf::add',
      doc: 'Puts more on it.',
      returns: 'int',
      params: [
        { name: 'tins', type: 'int' },
        { name: 'isNew', type: 'bool' },
      ],
      signature: 'int Shelf::add(int tins, bool isNew)',
    },
  },
  wires: [
    'main.cpp#main creates shelf.h#shop.Shelf',
    'main.cpp#main calls shelf.cpp#shop.Shelf.add',
    'main.cpp#main calls shelf.h#shop.Shelf.count',
    'shelf.cpp#shop.Shelf.add calls shelf.cpp#shop.half',
    'shelf.cpp#shop.Shelf.add calls shelf.h#shop.Shelf.count',
  ],
  edit: { path: 'shelf.cpp', from: 'return of / 2', to: 'return of / 3', touched: ['half'] },
  half: { path: 'shelf.cpp', from: 'if (count_ + half(tins) > most_)', to: 'if (count_ + half(' },
  parts: {
    id: 'shelf.cpp#shop.Shelf.add',
    are: [
      'input: Take tins and is new',
      'check: Give back 0 if count + half is more than most',
      'step: Add tins to count',
      'output: Count and give it back',
    ],
  },
  many: (i, others) => ({
    path: `src/part${i % 40}/file${i}.${i % 2 ? 'cpp' : 'h'}`,
    text:
      i % 2 === 0
        ? `#pragma once\n#include <memory>\n#include <vector>\nnamespace app {\n/** Thing number ${i}. */\nclass Thing${i} : public Base {\n public:\n  explicit Thing${i}(int count);\n  int grow(int by);\n  int half() const { return count_ / 2; }\n  static std::unique_ptr<Thing${i}> make(int count);\n private:\n  int count_ = 0;\n  std::vector<int> all_;\n};\n}\n`
        : `#include "file${i - 1}.h"\n#include <iostream>\n${others.map((n) => `#include "../part${(n - (n % 2)) % 40}/file${n - (n % 2)}.h"`).join('\n')}
namespace app {
Thing${i - 1}::Thing${i - 1}(int count) : count_(count) {}
std::unique_ptr<Thing${i - 1}> Thing${i - 1}::make(int count) {
  if (count > 3) return nullptr;
  ${others.map((n) => `Thing${n - (n % 2)}::make(count + 1)->grow(2);`).join('\n  ')}
  for (const auto& one : all_) std::cout << one;
  return std::make_unique<Thing${i - 1}>(count);
}
int Thing${i - 1}::grow(int by) {
  count_ += by;
  return half();
}
}
`,
  }),
};
