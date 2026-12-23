import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'Main.swift': 'func start() {\n    let shelf = Shelf()\n    shelf.add(3)\n}\n',
    'Shelf.swift': `/// Where the teas stand. There can be many.
class Shelf {
    var count = 0

    /// Puts more on it.
    func add(_ tins: Int) {
        if tins == 0 {
            return
        }
        count = most() + tins
    }
}

func most() -> Int {
    return 20
}
`,
  },
  boxes: {
    'Main.swift#start': { kind: 'function' },
    'Shelf.swift#Shelf': { kind: 'class', doc: 'Where the teas stand.' },
    'Shelf.swift#Shelf.add': { kind: 'method', name: 'add', parentId: 'Shelf.swift#Shelf' },
    'Shelf.swift#most': { kind: 'function', returns: 'Int' },
  },
  wires: [
    'Main.swift#start calls Shelf.swift#Shelf.add',
    'Main.swift#start creates Shelf.swift#Shelf',
    'Shelf.swift#Shelf.add calls Shelf.swift#most',
  ],
  edit: { path: 'Shelf.swift', from: 'return 20', to: 'return 30', touched: ['most'] },
  half: { path: 'Shelf.swift', from: 'if tins == 0 {', to: 'if tins == (' },
  parts: {
    id: 'Shelf.swift#Shelf.add',
    are: ['input: Take tins', 'check: Stop if tins is 0', 'step: Set count'],
  },
  many: (i, others) => ({
    path: `Part${i % 40}/Thing${i}.swift`,
    text: `struct Thing${i} {
    var count: Int
    func grow(by: Int) -> Int { return check() + by }
    func check() -> Int { return count }
}
func make${i}(count: Int) -> Thing${i} {
    let own = Thing${i}(count: count)
    ${others.map((n) => `_ = make${n}(count: count + 1)`).join('\n    ')}
    _ = own.grow(by: count)
    return own
}
`,
  }),
};
