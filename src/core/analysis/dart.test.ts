import { describe, expect, it } from 'vitest';
import type { Part } from '../../shared';
import { boxesOf, readProject, wiresOf } from './testing';

const pubspec = 'name: tea_shop\ndependencies:\n  flutter:\n    sdk: flutter\n';
const shop = {
  'pubspec.yaml': pubspec,
  'lib/main.dart': `import 'package:flutter/material.dart';
import 'package:tea_shop/cart/cart.dart';
import 'cart/cart_page.dart' as pages;

void main() => runApp(const ShopApp());

class ShopApp extends StatelessWidget {
  const ShopApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Teas',
      home: pages.CartPage(cart: Cart.empty()),
    );
  }
}
`,
  'lib/cart/cart.dart': `import 'package:collection/collection.dart';
export 'tea.dart';
import 'tea.dart';

part 'cart.g.dart';

/// What someone wants to buy. Nothing is paid yet.
class Cart extends ChangeNotifier with Counted {
  Cart(this._teas);
  Cart.empty() : _teas = const [];
  factory Cart.fromJson(Map<String, dynamic> json) => _read(json);

  final List<Tea> _teas;
  static const most = 20;

  int get total => _teas.map((tea) => tea.price).fold(0, _plus);
  set owner(String name) => _rename(name);

  /// Puts one more in.
  void add(Tea tea) {
    if (_teas.length >= most) return;
    _teas.add(tea);
    notifyListeners();
  }

  void _rename(String to) {}
}

int _plus(int a, int b) => a + b;
mixin Counted {
  int counted = 0;
}
`,
  'lib/cart/cart_io.dart': `part of 'cart.dart';

Cart _read(Map<String, dynamic> json) => Cart([for (final one in json['teas']) Tea.fromJson(one)]);
`,
  'lib/cart/tea.dart': `enum Kind {
  green('Green', 70),
  black('Black', 95);

  const Kind(this.label, this.heat);
  final String label;
  final int heat;

  bool get isHot => heat > 80;
  static Kind named(String name) => values.firstWhere((kind) => kind.label == name);
}

sealed class Tea {
  const Tea(this.name, this.kind);
  factory Tea.fromJson(Map<String, dynamic> json) => Loose(json['name'] as String, Kind.named(json['kind']));
  final String name;
  final Kind kind;
  int get price;
}

final class Loose extends Tea {
  const Loose(super.name, super.kind);
  @override
  int get price => switch (kind) {
    Kind.green => 3,
    Kind(isHot: true) when name.isNotEmpty => costly(this),
    _ => 2,
  };
}

int costly(Tea tea) => tea.kind.isHot ? 5 : 4;
(int, String) both(Tea tea) => (tea.price, tea.name);
extension Loud on Tea {
  String shout() => name.toUpperCase();
}
typedef Teas = List<Tea>;
`,
  'lib/cart/cart_page.dart': `import 'package:flutter/material.dart';
import 'cart.dart';

class CartPage extends StatefulWidget {
  const CartPage({super.key, required this.cart});
  final Cart cart;

  @override
  State<CartPage> createState() => _CartPageState();
}

class _CartPageState extends State<CartPage> {
  int _count = 0;

  @override
  void initState() {
    super.initState();
    widget.cart.addListener(_changed);
  }

  void _changed() {
    setState(() => _count++);
  }

  @override
  Widget build(BuildContext context) {
    final (cost, name) = both(widget.cart.first);
    return Scaffold(
      appBar: AppBar(title: Text('Cart')),
      body: Column(children: [
        for (final tea in widget.cart.teas) TeaRow(tea: tea),
        if (_count > 0) Text('$_count changes') else const Empty(),
        ElevatedButton(onPressed: () => widget.cart.add(Loose('Sencha', .green)), child: const Text('Add')),
      ]),
    );
  }
}

class TeaRow extends StatelessWidget {
  const TeaRow({super.key, required this.tea});
  final Tea tea;
  @override
  Widget build(BuildContext context) => ListTile(title: Text(tea.shout()), subtitle: _price(context));
  Widget _price(BuildContext context) => Text('\${tea.price}');
}

class Empty extends StatelessWidget {
  const Empty({super.key});
  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
`,
};

describe('Dart', () => {
  it('reads what came with Dart 3 and after, and draws widgets as components', async () => {
    const graph = await readProject(shop).service.get();
    for (const file of Object.values(graph.files)) expect(file.problem, file.path).toBeUndefined();
    const boxes = Object.values(graph.symbols)
      .filter((box) => box.kind !== 'file')
      .map((box) => `${box.kind} ${box.id.replace('lib/', '')}`);
    expect(boxes.sort()).toEqual(
      [
        'function main.dart#main',
        'component main.dart#ShopApp',
        'class cart/cart.dart#Cart',
        'method cart/cart.dart#Cart.empty',
        'method cart/cart.dart#Cart.fromJson',
        'method cart/cart.dart#Cart.total',
        'method cart/cart.dart#Cart.owner',
        'method cart/cart.dart#Cart.add',
        'method cart/cart.dart#Cart._rename',
        'function cart/cart.dart#_plus',
        'class cart/cart.dart#Counted',
        'function cart/cart_io.dart#_read',
        'type cart/tea.dart#Kind',
        'method cart/tea.dart#Kind.isHot',
        'method cart/tea.dart#Kind.named',
        'class cart/tea.dart#Tea',
        'method cart/tea.dart#Tea.fromJson',
        'class cart/tea.dart#Loose',
        'method cart/tea.dart#Loose.price',
        'function cart/tea.dart#costly',
        'function cart/tea.dart#both',
        'method cart/tea.dart#Tea.shout',
        'type cart/tea.dart#Teas',
        'component cart/cart_page.dart#CartPage',
        'method cart/cart_page.dart#CartPage.initState',
        'method cart/cart_page.dart#CartPage._changed',
        'component cart/cart_page.dart#TeaRow',
        'method cart/cart_page.dart#TeaRow._price',
        'component cart/cart_page.dart#Empty',
      ].sort(),
    );
    const kind = graph.symbols['lib/cart/tea.dart#Kind'];
    // The whole enum, with the methods that the grammar doesn't know in there.
    expect([kind?.range.start.line, kind?.range.end.line]).toEqual([1, 11]);
    expect(graph.symbols['lib/cart/tea.dart#Kind.isHot']?.parentId).toBe('lib/cart/tea.dart#Kind');
    // The state right after a widget is part of it.
    expect(graph.symbols['lib/cart/cart_page.dart#CartPage']?.range.end.line).toBe(37);
    expect(graph.files['lib/main.dart']?.packages).toEqual(['flutter']);
  });

  it('follows imports, parts, exports, fields and what lists hold', async () => {
    const wires = (await wiresOf(shop)).map((wire) => wire.replaceAll('lib/', ''));
    expect(wires).toEqual([
      'cart/cart.dart#Cart extends cart/cart.dart#Counted',
      'cart/cart.dart#Cart.fromJson calls cart/cart_io.dart#_read',
      'cart/cart.dart#Cart.owner calls cart/cart.dart#Cart._rename',
      'cart/cart.dart#Cart.total uses cart/cart.dart#_plus',
      'cart/cart.dart#Cart.total uses cart/tea.dart#Loose.price ?',
      'cart/cart_io.dart#_read calls cart/tea.dart#Tea.fromJson',
      'cart/cart_io.dart#_read creates cart/cart.dart#Cart',
      'cart/cart_page.dart#CartPage calls cart/cart.dart#Cart.add',
      'cart/cart_page.dart#CartPage calls cart/tea.dart#both',
      'cart/cart_page.dart#CartPage creates cart/tea.dart#Loose',
      'cart/cart_page.dart#CartPage renders cart/cart_page.dart#Empty',
      'cart/cart_page.dart#CartPage renders cart/cart_page.dart#TeaRow',
      'cart/cart_page.dart#CartPage.initState uses cart/cart_page.dart#CartPage._changed',
      'cart/cart_page.dart#TeaRow calls cart/cart_page.dart#TeaRow._price',
      'cart/cart_page.dart#TeaRow calls cart/tea.dart#Tea.shout',
      'cart/cart_page.dart#TeaRow._price uses cart/tea.dart#Loose.price ?',
      'cart/tea.dart#Loose extends cart/tea.dart#Tea',
      'cart/tea.dart#Loose.price calls cart/tea.dart#costly',
      'cart/tea.dart#Tea.fromJson calls cart/tea.dart#Kind.named',
      'cart/tea.dart#Tea.fromJson creates cart/tea.dart#Loose',
      'cart/tea.dart#both uses cart/tea.dart#Loose.price ?',
      'cart/tea.dart#costly uses cart/tea.dart#Kind.isHot',
      'main.dart#ShopApp calls cart/cart.dart#Cart.empty',
      'main.dart#ShopApp renders cart/cart_page.dart#CartPage',
      'main.dart#main renders main.dart#ShopApp',
    ]);
  });

  it('makes no wire to a name that nobody brought in', async () => {
    const files = {
      'pubspec.yaml': pubspec,
      'lib/a.dart': `void helper() {}\nclass Tea { void pour() {} }\nclass _Own { void go() {} }\n`,
      'lib/b.dart': `import 'package:other/other.dart';\nvoid start() { helper(); Tea().pour(); final a = 3; a.helper(); }\n`,
      'lib/c.dart': `import 'a.dart' as a;\nvoid start(int helper) { a.helper(); print(helper); a.missing(); }\n`,
    };
    expect(await wiresOf(files)).toEqual(['lib/c.dart#start calls lib/a.dart#helper']);
  });

  it('knows a widget changed when only its state did', async () => {
    const project = readProject(shop);
    await project.service.get();
    const { touchedIn } = await import('./touched');
    const path = 'lib/cart/cart_page.dart';
    const before = shop[path];
    const after = before.replace("Text('Cart')", "Text('Your cart')");
    expect((await touchedIn(path, before, after)).map((one) => one.name)).toEqual(['CartPage']);
  });

  it('says what a widget shows and what a function does', async () => {
    const { service } = readProject(shop);
    await service.get();
    const said = (parts: Part[], deep = ''): string[] =>
      parts.flatMap((part) => [`${deep}${part.label}`, ...said(part.children, `${deep}  `)]);
    expect(said(await service.parts('lib/cart/cart_page.dart#CartPage'))).toMatchInlineSnapshot(`
      [
        "Remember cart",
        "Remember count",
        "When it appears",
        "Changed",
        "Make room for cost",
        "Work out name",
        "Show "Cart", a tea row for each tea, "…" and 2 more",
        "  Show "Cart"",
        "  For each tea",
        "    Show the tea row",
        "  If count is more than 0",
        "    Show "…"",
        "  If count is 0 or less",
        "    Show the empty",
        "  Show a button "Add"",
      ]
    `);
    expect(said(await service.parts('lib/cart/tea.dart#Loose.price'))).toMatchInlineSnapshot(`
      [
        "Choose by kind",
        "  When it's green: give back 3",
        "  When it's kind: give back costly",
        "  Otherwise: give back 2",
      ]
    `);
  });

  it('gets boxes from code that is odd', async () => {
    const odd = `abstract interface class A { void go(); }
base mixin B on A { }
class C = Object with B;
extension type Id(int value) implements int { bool get isOk => value > 0; }
external int zed();
late final Map<String, List<A>> all;
class E implements Exception;
Future<T> wait<T extends A>(T a, [int n = 1_000]) async { await for (final (x, y) in many) { yield* x; } return a; }
void f({required void Function(int, String)? then}) { if (then case final it?) { it(1, 'a'); } list..add(1)..remove(2); }
`;
    expect((await readProject({ 'a.dart': odd }).service.get()).files['a.dart']?.problem).toBeUndefined();
    expect(await boxesOf({ 'a.dart': odd })).toMatchInlineSnapshot(`
      [
        "class a.dart#A",
        "class a.dart#B",
        "class a.dart#C",
        "class a.dart#Id",
        "method a.dart#Id.isOk",
        "value a.dart#all",
        "class a.dart#E",
        "function a.dart#wait",
        "function a.dart#f",
      ]
    `);
  });
});
