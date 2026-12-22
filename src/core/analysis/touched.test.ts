import { describe, expect, it } from 'vitest';
import { touchedSymbols } from './touched';

const say = (path: string, before: string | null, after: string | null) =>
  touchedSymbols(path, before, after).map((t) => `${t.change} ${t.id.split('#')[1]}`);

const cart = `
import { tax } from './tax';
/** Things to buy. */
export class Cart {
  items: string[] = [];
  add(item: string) {
    this.items.push(item);
  }
  total() {
    return tax(this.items.length);
  }
}
export function empty() {
  return new Cart();
}
`;

describe('touchedSymbols', () => {
  it('names the method, not the class around it', () => {
    expect(say('a.ts', cart, cart.replace('push(item)', 'push(item.trim())'))).toEqual(['changed Cart.add']);
    expect(touchedSymbols('a.ts', cart, cart.replace('push(item)', 'push(1)'))).toEqual([
      { id: 'a.ts#Cart.add', name: 'Cart.add', change: 'changed' },
    ]);
  });
  it('names the class when its own fields change', () => {
    expect(say('a.ts', cart, cart.replace('= [];', "= ['tea'];"))).toEqual(['changed Cart']);
  });
  it('says what was added and removed', () => {
    expect(say('a.ts', cart, `${cart}\nconst rate = 2;\n`)).toEqual(['added rate']);
    expect(say('a.ts', cart, cart.replace(/ {2}total[\s\S]*?\n {2}\}\n/, ''))).toEqual([
      'removed Cart.total',
    ]);
    expect(say('a.ts', null, 'export const a = () => 1;')).toEqual(['added a']);
    expect(say('a.ts', 'export const a = () => 1;', null)).toEqual(['removed a']);
  });
  it('ignores moves and spaces, but not comments', () => {
    const [head, ...rest] = cart.split('export function');
    expect(say('a.ts', cart, `export function${rest.join('')}\n\n\n${head}`)).toEqual([]);
    expect(say('a.ts', cart, cart.replace(/\n {2}/g, '\n\t\t'))).toEqual([]);
    expect(say('a.ts', cart, cart.replace('Things to buy.', 'What you want.'))).toEqual(['changed Cart']);
  });
  it("doesn't call things removed because the code is half written", () => {
    const half = cart.replace('add(item: string) {', 'add(item: string) { if (');
    expect(say('a.ts', cart, half).filter((line) => line.startsWith('removed'))).toEqual([]);
    expect(() => say('a.ts', cart, cart.slice(0, 80))).not.toThrow();
  });
  it('keeps going on anything', () => {
    for (const text of ['', '{{{{', 'class', '\u0000\u0001', '<<<<<<< HEAD\nfunction a() {}\n=======']) {
      expect(() => say('a.tsx', cart, text)).not.toThrow();
      expect(() => say('a.py', 'def a(): pass', text)).not.toThrow();
    }
    expect(say('a.css', 'a {}', 'b {}')).toEqual([]);
  });
  it('reads Python', () => {
    const before = `
RATE = 2

class Shop:
    """Sells tea."""

    def __init__(self):
        self.items = []

    @property
    def total(self):
        return sum(
    len(x) for x in self.items)

    async def add(self, item):
        self.items.append(item)

def main():
    def inner():
        return """
def not_me(): pass
"""
    return inner()
`;
    expect(say('a.py', null, before)).toEqual([
      'added RATE',
      'added Shop',
      'added Shop.__init__',
      'added Shop.total',
      'added Shop.add',
      'added main',
      'added main.inner',
    ]);
    expect(say('a.py', before, before.replace('append(item)', 'append(item or "")'))).toEqual([
      'changed Shop.add',
    ]);
    expect(say('a.py', before, before.replace('    return inner()', '    return inner() + ""'))).toEqual([
      'changed main',
    ]);
  });
  it('is quick on a long file', () => {
    const long = Array.from(
      { length: 1500 },
      (_, i) => `export function f${i}(a: number) {\n  return a + ${i};\n}\n`,
    );
    const before = long.join('\n');
    const at = performance.now();
    expect(say('a.ts', before, before.replace('a + 700;', 'a - 700;'))).toEqual(['changed f700']);
    expect(performance.now() - at).toBeLessThan(1500);
  });
});
