import { describe, expect, it } from 'vitest';
import { builtInAssets } from './assets';
import { readPython } from './python/read';
import { scanPython } from './python/scan';
import { boxesOf, readProject, wiresOf } from './testing';
import { loadTree } from './load';

const parse = await loadTree('python', builtInAssets);
const read = (text: string, path = 'a.py') => readPython(path, parse(text));
const SHOP = `
"""A shop."""
from __future__ import annotations
import os
from dataclasses import dataclass, field

RATE: float = 1.2
A, B = 1, 2
double = lambda x, y=2: x * 2

# How many items fit.
LIMIT = 5

@dataclass(frozen=True)
class Item:
    """One thing. With a price."""
    name: str
    tags: list[str] = field(default_factory=list)

    def label(self, short: bool = False, *args, **kwargs) -> str:
        return self.name

class Shop(Base[int], metaclass=Meta):
    @property
    def total(self): return 1
    @total.setter
    def total(self, value): pass
    @staticmethod
    def make(size): return Shop()
    async def open(self):
        def inner(): pass
        return inner

def _hidden(a, /, b, *, c: "Item | None" = None): pass
if True:
    def later(): pass
`;

describe('boxes in Python', () => {
  it('names functions, classes, methods and values', () => {
    expect(read(SHOP).symbols.map((s) => `${s.kind} ${s.id.split('#')[1]}`)).toEqual([
      'value RATE',
      'function double',
      'value LIMIT',
      'class Item',
      'method Item.label',
      'class Shop',
      'method Shop.total',
      'method Shop.total~2',
      'method Shop.make',
      'method Shop.open',
      'function Shop.open.inner',
      'function _hidden',
      'function later',
    ]);
  });
  it('describes them for people', () => {
    const { symbols } = read(SHOP);
    const find = (id: string) => symbols.find((s) => s.id === `a.py#${id}`);
    expect(find('Item')).toMatchObject({
      doc: 'One thing.',
      signature: 'class Item',
      exported: true,
      range: { start: { line: 14, column: 0 }, end: { line: 21, column: 24 } },
      nameRange: { start: { line: 15, column: 6 }, end: { line: 15, column: 10 } },
    });
    expect(find('Item.label')).toMatchObject({
      signature: 'label(short: bool = False, *args, **kwargs) -> str',
      returns: 'str',
      params: [
        { name: 'short', type: 'bool', optional: true },
        { name: '*args', type: undefined, optional: true },
        { name: '**kwargs', type: undefined, optional: true },
      ],
    });
    expect(find('Shop.make')?.params.map((p) => p.name)).toEqual(['size']);
    expect(find('Shop.open')?.async).toBe(true);
    expect(find('LIMIT')?.doc).toBe('How many items fit.');
    expect(find('_hidden')).toMatchObject({
      exported: false,
      signature: '_hidden(a, /, b, *, c: "Item | None" = None)',
    });
    expect(find('double')?.params.map((p) => p.name)).toEqual(['x', 'y']);
  });
  it('compares code, not its looks or name', () => {
    const hash = (text: string) => read(text).symbols[0]?.bodyHash;
    const base =
      'def pour(cup):\n    """Doc."""\n    if cup:\n        fill(cup)\n        stop()\n    return pour(cup)\n';
    expect(hash(base.replaceAll('pour', 'tip').replace('Doc', 'Other'))).toBe(hash(base));
    expect(hash(base.replaceAll('    ', '\t').replace('fill(cup)', 'fill(cup)  # full\n'))).toBe(hash(base));
    expect(hash(base.replace('        stop()', '    stop()'))).not.toBe(hash(base));
    expect(hash(base.replace('fill', 'spill'))).not.toBe(hash(base));
  });
  it('gives the same names with and without the parser', () => {
    const strange = `${SHOP}
class A:
    x = {
        'a': 1,
}
    def go(self):
        s = '''
def not_me(): pass
'''
        return s  \\
            + ''
    # a comment at an odd place
# and here
    def after(self): pass
def f(): return 1
class Empty: pass
def g(): pass; h = 1
`;
    expect(scanPython(strange).map((b) => b.own)).toEqual(
      read(strange).symbols.map((s) => s.id.slice(s.id.indexOf('#') + 1)),
    );
  });
});

describe('wires in Python', () => {
  it('follows imports, classes, self and what variables hold', async () => {
    expect(
      await wiresOf({
        'shop/__init__.py': 'from .cart import Cart\nfrom . import money',
        'shop/base.py':
          'class Base:\n    def log(self): pass\n    @classmethod\n    def make(cls): return cls()\n',
        'shop/cart.py': `
from shop.base import Base
from .money import tax as add_tax
import shop.money as m

class Cart(Base):
    def __init__(self, till: "Till" = None):
        super().__init__()
        self.till = Till()
        self.other = till or Till()
    def total(self):
        self.log()
        self.till.ring()
        self.other.ring()
        return add_tax(m.LIMIT) + m.tax(1)
    @property
    def size(self): return 1

class Till:
    def ring(self): pass
`,
        'shop/money.py': 'LIMIT = 3\ndef tax(x): return x\n',
        'main.py': `
import shop
from shop import Cart, money
from shop.base import *

def make_cart() -> Cart: ...
def quick(): return Cart()

def main(cart: Cart, items):
    cart.total()
    c = Cart()
    c.log()
    make_cart().total()
    quick().size
    shop.money.tax(1)
    for item in items: money.tax(item)
    with Cart() as open_cart: open_cart.log()
    Base.make().log()
    return list(map(money.tax, items))

if __name__ == '__main__':
    main(None, [])
`,
      }),
    ).toEqual(
      [
        'main.py calls main.py#main',
        'main.py#main calls main.py#make_cart',
        'main.py#main calls main.py#quick',
        'main.py#main calls shop/base.py#Base.log',
        'main.py#main calls shop/base.py#Base.make',
        'main.py#main calls shop/cart.py#Cart.total',
        'main.py#main calls shop/money.py#tax',
        'main.py#main creates shop/cart.py#Cart',
        'main.py#main uses shop/cart.py#Cart.size',
        'main.py#main uses shop/money.py#tax',
        'main.py#quick creates shop/cart.py#Cart',
        'shop/base.py#Base.make creates shop/base.py#Base',
        'shop/cart.py#Cart extends shop/base.py#Base',
        'shop/cart.py#Cart.__init__ creates shop/cart.py#Till',
        'shop/cart.py#Cart.total calls shop/base.py#Base.log',
        'shop/cart.py#Cart.total calls shop/cart.py#Till.ring',
        'shop/cart.py#Cart.total calls shop/money.py#tax',
        'shop/cart.py#Cart.total uses shop/money.py#LIMIT',
      ].sort(),
    );
  });
  it('says so when it only goes by the name', async () => {
    expect(
      await wiresOf({
        'a.py':
          'class Kettle:\n    def boil_water(self): pass\n    def add(self): pass\nclass Pot:\n    def add(self): pass\n',
        'b.py':
          'def go(thing, kettle, items):\n    thing.boil_water()\n    kettle.add()\n    items.add(1)\n    items.append(2)\n    "".join(items)\n',
      }),
    ).toEqual(['b.py#go calls a.py#Kettle.add ?', 'b.py#go calls a.py#Kettle.boil_water ?']);
  });
  it('is not fooled by local names', async () => {
    expect(
      await wiresOf({
        'a.py':
          'def go(): pass\ndef run(go):\n    go()\n    [print(go) for go in go]\ndef f():\n    go = 1\n    return go\nclass A:\n    def go(self): pass\n    def b(self): go()\n@go\ndef d(): pass\n',
      }),
    ).toEqual(['a.py#A.b calls a.py#go', 'a.py#d uses a.py#go']);
  });
  it('lists what a file imports', async () => {
    const graph = await readProject({
      'src/app/__init__.py': '',
      'src/app/a.py':
        'import os.path, requests\nfrom app import b\nfrom app.c import thing\nfrom .d import *',
      'src/app/b.py': '',
      'src/app/c.py': 'thing = 1',
      'src/app/d.py': '',
    }).service.get();
    expect(graph.files['src/app/a.py']).toMatchObject({
      imports: ['src/app/b.py', 'src/app/c.py', 'src/app/d.py'],
      packages: ['os', 'requests'],
    });
  });
  it('keeps the last good version of a file that broke', async () => {
    const p = readProject({ 'a.py': 'def go(): pass\ngo()\n' });
    const before = await p.wires();
    await p.write({ 'a.py': 'def go(:\n  go(((' });
    expect(await p.wires()).toEqual(before);
    expect((await p.service.get()).files['a.py']?.problem).toContain('Line 1');
  });
  it('sees one function where the types were written down several times', async () => {
    const text = `import typing as t
@t.overload
def find(key: str) -> str: ...
@t.overload
def find(key: int) -> int: ...
def find(key):
    return look(key)
def look(key): pass
`;
    expect(await boxesOf({ 'a.py': text })).toEqual(['function a.py#find', 'function a.py#look']);
    expect(scanPython(text).map((b) => b.own)).toEqual(['find', 'look']);
  });
});
