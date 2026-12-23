import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'Cargo.toml': '[package]\nname = "tea"\n',
    'src/main.rs': `mod shelf;
use shelf::Shelf;

fn main() {
    let mut shelf = Shelf::new();
    shelf.add(3);
    println!("{}", shelf.total());
}
`,
    'src/shelf.rs': `/// Where the teas stand. There can be many.
pub struct Shelf { tins: Vec<u32> }

impl Shelf {
    pub fn new() -> Self { Shelf { tins: Vec::new() } }
    /// Puts one more on it.
    pub fn add(&mut self, tin: u32) {
        if tin == 0 {
            return;
        }
        self.tins.push(tin);
    }
    pub fn total(&self) -> u32 { sum(&self.tins) }
}

fn sum(all: &[u32]) -> u32 { all.iter().sum() }
`,
  },
  boxes: {
    'src/main.rs#main': { kind: 'function', exported: false },
    'src/shelf.rs#Shelf': { kind: 'class', doc: 'Where the teas stand.', exported: true },
    'src/shelf.rs#Shelf.new': { kind: 'method', name: 'new', parentId: 'src/shelf.rs#Shelf' },
    'src/shelf.rs#Shelf.add': {
      kind: 'method',
      doc: 'Puts one more on it.',
      params: [{ name: 'tin', type: 'u32' }],
      signature: 'pub fn add(&mut self, tin: u32)',
    },
    'src/shelf.rs#Shelf.total': { kind: 'method', returns: 'u32' },
    'src/shelf.rs#sum': { kind: 'function' },
  },
  wires: [
    'src/main.rs#main calls src/shelf.rs#Shelf.add',
    'src/main.rs#main calls src/shelf.rs#Shelf.new',
    'src/main.rs#main calls src/shelf.rs#Shelf.total',
    'src/shelf.rs#Shelf.new creates src/shelf.rs#Shelf',
    'src/shelf.rs#Shelf.total calls src/shelf.rs#sum',
  ],
  edit: { path: 'src/shelf.rs', from: 'tin == 0', to: 'tin < 2', touched: ['Shelf::add'] },
  half: { path: 'src/shelf.rs', from: 'if tin == 0 {', to: 'if tin == (' },
  parts: {
    id: 'src/shelf.rs#Shelf.add',
    are: ['input: Take tin', 'check: Stop if tin is 0', 'step: Add tin to tins'],
  },
  many: (i, others) => ({
    path: `src/part${i % 40}/file${i}.rs`,
    text: `use std::collections::HashMap;
${others.map((n) => `use crate::part${n % 40}::file${n}::{make${n}, Thing${n}};`).join('\n')}
/// Thing number ${i}.
#[derive(Debug, Clone)]
pub struct Thing${i} { pub id: String, pub count: u32 }
impl Thing${i} {
    pub fn grow(&mut self, by: u32) -> u32 { self.count += by; self.check() }
    fn check(&self) -> u32 { if self.count > 3 { return 0; } self.count }
}
pub fn make${i}(count: u32) -> Thing${i} {
    let mut own = Thing${i} { id: String::from("a"), count };
    let mut seen: HashMap<String, u32> = HashMap::new();
    ${others.map((n) => `let t${n}: Thing${n} = make${n}(count + 1);\n    seen.insert(t${n}.id.clone(), t${n}.count);`).join('\n    ')}
    for (name, value) in seen.iter() { println!("{} {}", name, own.grow(*value)); }
    own
}
`,
  }),
};
