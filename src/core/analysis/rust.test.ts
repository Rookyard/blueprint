import { describe, expect, it } from 'vitest';
import type { Part } from '../../shared';
import { boxesOf, readProject, wiresOf } from './testing';

const cargo = '[package]\nname = "tea-shop"\nversion = "0.1.0"\n';
const shop = {
  'Cargo.toml': cargo,
  'src/main.rs': `mod cart;
mod pay;
use crate::cart::{Cart, item::Item as Thing};
use pay::{Payer, Card};

fn main() {
    let mut cart = Cart::new("Sam");
    cart.add(Thing::new("Sencha", 3));
    println!("{} costs {}", cart.owner, cart.total());
    settle(&cart, &Card { limit: 100 });
}

fn settle(cart: &Cart, by: &dyn Payer) -> bool {
    by.pay(cart.total())
}
`,
  'src/cart/mod.rs': `pub mod item;
use self::item::Item;
use std::collections::HashMap;

/// What someone wants to buy. Nothing is paid yet.
#[derive(Debug, Clone)]
pub struct Cart {
    pub owner: String,
    items: Vec<Item>,
    notes: HashMap<String, Item>,
}

const MOST: usize = 20;

impl Cart {
    pub fn new(owner: &str) -> Self {
        Self { owner: owner.into(), items: vec![], notes: HashMap::new() }
    }
    /// Puts one more in.
    pub fn add(&mut self, item: Item) {
        if self.items.len() >= MOST {
            return;
        }
        self.items.push(item);
    }
    pub fn total(&self) -> u32 {
        let extra = self.notes.values().map(|note| note.price()).sum::<u32>();
        self.items.iter().map(|item| item.price()).sum::<u32>() + extra
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adds_up() {
        let mut cart = Cart::new("a");
        cart.add(Item::new("b", 2));
        assert_eq!(cart.total(), 2);
    }
}
`,
  'src/cart/item.rs': `use std::fmt;

pub struct Item { name: String, price: u32 }

impl Item {
    pub fn new(name: &str, price: u32) -> Item { Item { name: name.to_string(), price } }
    pub fn price(&self) -> u32 { self.price }
}

impl fmt::Display for Item {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { write!(f, "{} {}", self.name, self.price()) }
}
`,
  'src/pay.rs': `pub trait Payer {
    fn pay(&self, amount: u32) -> bool;
    fn pay_twice(&self, amount: u32) -> bool { self.pay(amount) && self.pay(amount) }
}
pub struct Card { pub limit: u32 }
impl Payer for Card {
    fn pay(&self, amount: u32) -> bool { amount <= self.limit }
}
`,
};

describe('Rust', () => {
  it('finds functions, types, methods and tests', async () => {
    expect(await boxesOf(shop)).toEqual([
      'class src/cart/item.rs#Item',
      'method src/cart/item.rs#Item.new',
      'method src/cart/item.rs#Item.price',
      'method src/cart/item.rs#Item.fmt',
      'class src/cart/mod.rs#Cart',
      'value src/cart/mod.rs#MOST',
      'method src/cart/mod.rs#Cart.new',
      'method src/cart/mod.rs#Cart.add',
      'method src/cart/mod.rs#Cart.total',
      'function src/cart/mod.rs#tests.adds_up',
      'function src/main.rs#main',
      'function src/main.rs#settle',
      'type src/pay.rs#Payer',
      'method src/pay.rs#Payer.pay_twice',
      'class src/pay.rs#Card',
      'method src/pay.rs#Card.pay',
    ]);
  });

  it('follows calls through modules, types, closures and macros', async () => {
    expect(await wiresOf(shop)).toEqual([
      'src/cart/item.rs#Item.fmt calls src/cart/item.rs#Item.price',
      'src/cart/item.rs#Item.new creates src/cart/item.rs#Item',
      'src/cart/mod.rs#Cart.add uses src/cart/mod.rs#MOST',
      'src/cart/mod.rs#Cart.new creates src/cart/mod.rs#Cart',
      'src/cart/mod.rs#Cart.total calls src/cart/item.rs#Item.price',
      'src/cart/mod.rs#tests.adds_up calls src/cart/item.rs#Item.new',
      'src/cart/mod.rs#tests.adds_up calls src/cart/mod.rs#Cart.add',
      'src/cart/mod.rs#tests.adds_up calls src/cart/mod.rs#Cart.new',
      'src/cart/mod.rs#tests.adds_up calls src/cart/mod.rs#Cart.total',
      'src/main.rs#main calls src/cart/item.rs#Item.new',
      'src/main.rs#main calls src/cart/mod.rs#Cart.add',
      'src/main.rs#main calls src/cart/mod.rs#Cart.new',
      'src/main.rs#main calls src/cart/mod.rs#Cart.total',
      'src/main.rs#main calls src/main.rs#settle',
      'src/main.rs#main creates src/pay.rs#Card',
      'src/main.rs#settle calls src/cart/mod.rs#Cart.total',
      'src/main.rs#settle calls src/pay.rs#Card.pay ?',
      'src/pay.rs#Card extends src/pay.rs#Payer',
      'src/pay.rs#Payer.pay_twice calls src/pay.rs#Card.pay ?',
    ]);
  });

  it('says what a function is', async () => {
    const graph = await readProject(shop).service.get();
    const cart = graph.symbols['src/cart/mod.rs#Cart'];
    expect(cart).toMatchObject({
      doc: 'What someone wants to buy.',
      exported: true,
      signature: 'pub struct Cart',
    });
    expect(cart?.range.start.line).toBe(6);
    expect(graph.symbols['src/cart/mod.rs#Cart.add']).toMatchObject({
      name: 'add',
      parentId: 'src/cart/mod.rs#Cart',
      doc: 'Puts one more in.',
      params: [{ name: 'item', type: 'Item' }],
      signature: 'pub fn add(&mut self, item: Item)',
    });
    expect(graph.files['src/main.rs']?.imports.sort()).toEqual([
      'src/cart/item.rs',
      'src/cart/mod.rs',
      'src/pay.rs',
    ]);
  });

  it('follows one crate of a workspace into another, and what a crate hands on', async () => {
    const files = {
      'Cargo.toml': '[workspace]\nmembers = ["crates/*"]\n',
      'crates/core/Cargo.toml': '[package]\nname = "shop-core"\n',
      'crates/core/src/lib.rs':
        'mod price;\npub use price::{total, Price};\npub mod deep;\npub use deep::*;\n',
      'crates/core/src/price.rs':
        'pub struct Price(pub u32);\nimpl Price { pub fn half(&self) -> u32 { self.0 / 2 } }\npub fn total(all: &[Price]) -> Price { Price(0) }\n',
      'crates/core/src/deep.rs':
        'pub fn dig() {}\npub enum Shade { Light, Dark(u8) }\nimpl Shade { pub fn name(&self) -> String { String::new() } }\n',
      'crates/app/Cargo.toml':
        '[package]\nname = "app"\n[dependencies]\nshop-core = { path = "../core" }\nserde = "1"\n',
      'crates/app/src/main.rs': `use shop_core::{total, Shade};
use serde::Serialize;
macro_rules! say { ($x:expr) => { shout($x) }; }
fn shout(x: u32) {}
fn main() {
    let all = total(&[]);
    if let Some(half) = Some(all.half()) { say!(half); }
    shop_core::dig();
    let shade = Shade::Dark(2);
    shade.name();
}
`,
      'crates/app/tests/whole.rs':
        'mod common;\nuse shop_core::dig;\n#[test]\nfn works() { common::ready(); dig(); }\n',
      'crates/app/tests/common/mod.rs': 'pub fn ready() {}\n',
    };
    const project = readProject(files);
    expect(await project.wires()).toEqual([
      'crates/app/src/main.rs#main calls crates/app/src/main.rs#say',
      'crates/app/src/main.rs#main calls crates/core/src/deep.rs#Shade.name',
      'crates/app/src/main.rs#main calls crates/core/src/deep.rs#dig',
      'crates/app/src/main.rs#main calls crates/core/src/price.rs#Price.half',
      'crates/app/src/main.rs#main calls crates/core/src/price.rs#total',
      'crates/app/src/main.rs#main creates crates/core/src/deep.rs#Shade',
      'crates/app/src/main.rs#say calls crates/app/src/main.rs#shout',
      'crates/app/tests/whole.rs#works calls crates/app/tests/common/mod.rs#ready',
      'crates/app/tests/whole.rs#works calls crates/core/src/deep.rs#dig',
      'crates/core/src/price.rs#total creates crates/core/src/price.rs#Price',
    ]);
    const graph = await project.service.get();
    expect(graph.files['crates/app/src/main.rs']?.packages).toEqual(['serde']);
  });

  it('makes no wire when it is only a guess among several, or comes from a library', async () => {
    const wires = await wiresOf({
      'Cargo.toml': cargo,
      'src/lib.rs': `mod a; mod b;
use std::fs::File;
fn go(x: Unknown) { x.render(); let f = File::open("a"); f.unwrap().render(); let mut v: Vec<u8> = Vec::new(); v.sweep(); }
fn some(run: fn()) { run(); }
fn run() {}
`,
      'src/a.rs': 'pub struct A;\nimpl A { pub fn render(&self) {} pub fn sweep(&self) {} }\n',
      'src/b.rs': 'pub struct B;\nimpl B { pub fn render(&self) {} }\n',
    });
    expect(wires).toEqual([]);
  });

  it('keeps the last good reading while someone is typing', async () => {
    const project = readProject({ 'src/lib.rs': 'fn one() { two(); }\nfn two() {}\n' });
    await project.service.get();
    await project.write({ 'src/lib.rs': 'fn one() { two(; }\nfn two( {}\n' });
    const graph = await project.service.get();
    expect(Object.keys(graph.symbols)).toEqual(['src/lib.rs#one', 'src/lib.rs#two']);
    expect(graph.files['src/lib.rs']?.problem).toMatch(/^Line 1: this doesn't read as Rust/);
  });

  it('takes a function apart', async () => {
    const say = (parts: Part[], depth = 0): string[] =>
      parts.flatMap((part) => [
        `${'  '.repeat(depth)}${part.kind}: ${part.label}`,
        ...say(part.children, depth + 1),
      ]);
    const text = `
pub struct Shelf { teas: Vec<Tea>, name: String }
pub enum Taste { Mild, VeryStrong }
fn restock(shelf: &mut Shelf, orders: &[Order]) -> Result<u32, Error> {
    if orders.is_empty() {
        return Err(Error::NoOrders);
    }
    let mut count = 0;
    for order in orders.iter() {
        let tea = find_tea(&order.name)?;
        shelf.add(tea.clone());
        count += 1;
    }
    match shelf.taste {
        Taste::Mild => warm_up(shelf),
        Taste::VeryStrong => cool_down(shelf),
    }
    let Some(first) = shelf.teas.first() else { return Ok(0) };
    println!("{}", first.name);
    save(shelf).await?;
    Ok(count)
}
`;
    const project = readProject({ 'a.rs': text });
    expect(say(await project.service.parts('a.rs#restock'))).toMatchInlineSnapshot(`
      [
        "input: Take shelf and orders",
        "error: Stop with an error if there are no orders",
        "step: Start with count at 0",
        "loop: For each order",
        "  step: Find the tea",
        "  step: Add tea to shelf",
        "  step: Add 1 to count",
        "choice: Choose by shelf taste",
        "  choice: When it's mild: warm up",
        "  choice: When it's very strong: run cool down",
        "step: Work out first",
        "check: Give back 0 if one thing is missing",
        "step: Print a message",
        "step: Save the shelf",
        "output: Give back count",
      ]
    `);
    expect(say(await project.service.parts('a.rs#Shelf'))).toMatchInlineSnapshot(`
      [
        "state: Remember teas and name",
      ]
    `);
    expect(say(await project.service.parts('a.rs#Taste'))).toMatchInlineSnapshot(`
      [
        "state: Choose from mild and very strong",
      ]
    `);
  });
});
