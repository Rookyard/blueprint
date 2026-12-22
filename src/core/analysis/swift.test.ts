import { describe, expect, it } from 'vitest';
import { builtInAssets } from './assets';
import { readSwift } from './swift/read';
import { readySwift } from './swift/ready';
import { scanSwift } from './swift/scan';
import { boxesOf, readProject, wiresOf } from './testing';
import { Lines } from './text';
import { touchedSymbols } from './touched';
import { loadTree } from './tree';

/** An app with a package of its own. */
const files = {
  'App/ShopApp.swift': `import SwiftUI

/// Where the shop opens.
@main
struct ShopApp: App {
    @StateObject private var shelf = Shelf()
    var body: some Scene {
        WindowGroup { ShelfView(shelf: shelf) }
    }
}
`,
  'App/ShelfView.swift': `import SwiftUI
import Teas

struct ShelfView: View {
    @ObservedObject var shelf: Shelf
    @State private var isAdding = false
    let title: String

    var body: some View {
        NavigationStack {
            header
            List(shelf.teas) { tea in
                TeaRow(tea: tea)
                    .onTapGesture { tea.pour(into: Cup()) }
            }
            if shelf.isEmpty {
                Text("No tea left")
            }
        }
        .card()
        .task { await shelf.load() }
        .sheet(isPresented: $isAdding) { AddView(onAdd: shelf.add) }
    }

    private var header: some View { Text(title.shouted()) }
}

struct TeaRow: View {
    let tea: Tea
    var body: some View { Text(tea.label) }
}

struct AddView: View {
    let onAdd: (Tea) -> Void
    var body: some View { Button("Add") { onAdd(Tea(name: "mint")) } }
}
`,
  'App/Shelf.swift': `import Foundation
import Teas

final class Shelf: ObservableObject, Keeper {
    @Published private(set) var teas: [Tea] = []
    private let store: Store = FileStore()
    var isEmpty: Bool { teas.isEmpty }

    func load() async {
        teas = await store.all().filter { $0.isStrong }
        guard let first = teas.first else { return }
        first.pour(into: Cup())
        keep(first)
    }
    func add(_ tea: Tea) { teas.append(tea) }
    func add(name: String) { add(Tea(name: name)) }
    func keep(_ tea: Tea) {}
}
`,
  'App/More.swift': `import SwiftUI
extension View {
    func card() -> some View { padding() }
}
extension String {
    func shouted() -> String { uppercased() }
}
extension Shelf {
    func clear() { add(name: "empty") }
}
`,
  'Packages/Teas/Sources/Teas/Tea.swift': `/// One kind of tea.
public struct Tea: Identifiable {
    public let id = UUID()
    public var name: String
    var strength = 3

    public var label: String { "\\(name), \\(kind.word)" }
    var kind: Kind { strength > 3 ? .strong : .mild }
    public var isStrong: Bool { kind == .strong }

    public init(name: String) { self.name = name }

    /// Pours a cup.
    public func pour(into cup: Cup, times: Int = 1) { cup.fill(with: self) }

    enum Kind { case mild, strong
        var word: String { "\\(self)" }
    }
}
public struct Cup { public init() {}; func fill(with tea: Tea) {} }
`,
  'Packages/Teas/Sources/Teas/Store.swift': `public protocol Keeper { func keep(_ tea: Tea) }
public protocol Store { func all() async -> [Tea] }
public struct FileStore: Store {
    public init() {}
    public func all() async -> [Tea] { [] }
}
extension Store { func count() async -> Int { await all().count } }
`,
};
const short = (text: string) => text.replace(/(Packages\/Teas\/Sources\/Teas|App)\//g, '');

describe('Swift', () => {
  it('finds types, views and what they do', async () => {
    const { service } = readProject(files);
    const graph = await service.get();
    const boxes = Object.values(graph.symbols).map((s) => short(`${s.kind} ${s.id}`));
    expect(boxes.filter((box) => /ShopApp|ShelfView|More/.test(box))).toEqual(
      [
        'class More.swift#Shelf',
        'class More.swift#String',
        'class More.swift#View',
        'component ShelfView.swift#AddView',
        'component ShelfView.swift#ShelfView',
        'component ShelfView.swift#TeaRow',
        'component ShopApp.swift#ShopApp',
        'method More.swift#Shelf.clear',
        'method More.swift#String.shouted',
        'method More.swift#View.card',
        'method ShelfView.swift#ShelfView.header',
      ].sort((a, b) => boxes.indexOf(a) - boxes.indexOf(b)),
    );
    expect(graph.symbols['App/ShelfView.swift#ShelfView']).toMatchObject({
      signature: 'struct ShelfView: View',
      params: [
        { name: 'shelf', type: 'Shelf' },
        { name: 'title', type: 'String' },
      ],
    });
    const tea = 'Packages/Teas/Sources/Teas/Tea.swift#Tea';
    expect(graph.symbols[tea]).toMatchObject({ doc: 'One kind of tea.', exported: true });
    expect(graph.symbols[`${tea}.pour`]).toMatchObject({
      doc: 'Pours a cup.',
      parentId: tea,
      signature: 'pour(into cup: Cup, times: Int = 1)',
      params: [
        { name: 'cup', type: 'Cup' },
        { name: 'times', type: 'Int', optional: true },
      ],
    });
    expect(graph.symbols[`${tea}.init`]).toMatchObject({ name: 'init', kind: 'method' });
    expect(graph.symbols[`${tea}.Kind.word`]).toMatchObject({ parentId: `${tea}.Kind` });
    expect(graph.symbols['App/Shelf.swift#Shelf.load']).toMatchObject({ async: true });
    // The package of the project itself isn't one from outside.
    expect(graph.files['App/ShelfView.swift']).toMatchObject({ language: 'swift', packages: ['SwiftUI'] });
  });
  it('follows views, calls and extensions by their types', async () => {
    expect((await wiresOf(files)).map(short)).toEqual([
      'More.swift#Shelf extends Shelf.swift#Shelf',
      'More.swift#Shelf.clear calls Shelf.swift#Shelf.add~2',
      'Shelf.swift#Shelf creates Store.swift#FileStore',
      'Shelf.swift#Shelf extends Store.swift#Keeper',
      'Shelf.swift#Shelf.add~2 calls Shelf.swift#Shelf.add',
      'Shelf.swift#Shelf.add~2 creates Tea.swift#Tea',
      'Shelf.swift#Shelf.load calls Shelf.swift#Shelf.keep',
      'Shelf.swift#Shelf.load calls Store.swift#FileStore.all ?',
      'Shelf.swift#Shelf.load calls Tea.swift#Tea.pour',
      'Shelf.swift#Shelf.load creates Tea.swift#Cup',
      'Shelf.swift#Shelf.load uses Tea.swift#Tea.isStrong',
      'ShelfView.swift#AddView creates Tea.swift#Tea',
      'ShelfView.swift#ShelfView calls More.swift#View.card ?',
      'ShelfView.swift#ShelfView calls Shelf.swift#Shelf.load',
      'ShelfView.swift#ShelfView calls Tea.swift#Tea.pour',
      'ShelfView.swift#ShelfView creates Tea.swift#Cup',
      'ShelfView.swift#ShelfView renders ShelfView.swift#AddView',
      'ShelfView.swift#ShelfView renders ShelfView.swift#TeaRow',
      'ShelfView.swift#ShelfView uses Shelf.swift#Shelf.isEmpty',
      'ShelfView.swift#ShelfView uses ShelfView.swift#ShelfView.header',
      'ShelfView.swift#ShelfView.header calls More.swift#String.shouted',
      'ShelfView.swift#TeaRow uses Tea.swift#Tea.label',
      'ShopApp.swift#ShopApp creates Shelf.swift#Shelf',
      'ShopApp.swift#ShopApp renders ShelfView.swift#ShelfView',
      'Store.swift#FileStore extends Store.swift#Store',
      'Store.swift#Store.count calls Store.swift#FileStore.all ?',
      'Tea.swift#Tea.isStrong uses Tea.swift#Tea.kind',
      'Tea.swift#Tea.label uses Tea.swift#Tea.Kind.word',
      'Tea.swift#Tea.label uses Tea.swift#Tea.kind',
      'Tea.swift#Tea.pour calls Tea.swift#Cup.fill',
    ]);
  });
  it('takes views and functions apart', async () => {
    const { service } = readProject(files);
    const labels = async (id: string) => (await service.parts(id)).map((p) => `${p.kind}: ${p.label}`);
    expect(await labels('App/ShelfView.swift#ShelfView')).toEqual([
      'state: Remember shelf',
      'state: Remember is adding',
      'state: Remember title',
      'markup: Show the header, a tea row for each tea, "No tea left" and the add view',
      'member: Header',
    ]);
    expect(await labels('App/Shelf.swift#Shelf')).toEqual([
      'state: Remember teas',
      'state: Remember store',
      'member: Is it empty?',
      'member: Load',
      'member: Add',
      'member: Add',
      'member: Keep',
    ]);
    expect(await labels('App/Shelf.swift#Shelf.load')).toEqual([
      'step: Set teas',
      'check: Stop if teas has no first',
      'step: Run pour',
      'step: Keep the first',
    ]);
    expect(await labels('Packages/Teas/Sources/Teas/Tea.swift#Tea.Kind')).toEqual([
      'choice: Mild and strong',
      'member: Word',
    ]);
    expect(await labels('Packages/Teas/Sources/Teas/Tea.swift#Tea')).toContain('member: Set it up');
  });
  it('finds what a change touched, without a parser', () => {
    const text = files['App/ShelfView.swift'];
    const say = (after: string) =>
      touchedSymbols('ShelfView.swift', text, after).map((t) => `${t.change} ${t.name}`);
    expect(say(text.replace('No tea left', 'All gone'))).toEqual(['changed ShelfView']);
    expect(say(text.replace('title.shouted()', 'title'))).toEqual(['changed ShelfView.header']);
    expect(say(text.replace('Text(tea.label)', 'Text(tea.name)'))).toEqual(['changed TeaRow']);
    expect(say(text.replace(/\n {4}/g, '\n\t'))).toEqual([]);
    expect(say(text.replace(/struct AddView[\s\S]*$/, ''))).toEqual(['removed AddView']);
  });
  it('finds the same boxes as the parser', async () => {
    const parse = await loadTree('swift', builtInAssets);
    const text = `import SwiftUI
@available(iOS 17, *) public final class Shelf<T: Tea>: Base<T>, Keeper where T: Codable {
  @Guarded("}") private var sizes = [1, 2], more: [Int]
  static let make: (Int) -> Int = { $0 + 1 }
  lazy var kept: Int = { 3 }()
  var watched = 0 { didSet { go() } }
  var plain: Int?
  var worked: Int { get { 3 } set { go(newValue) } }
  enum Size: Int { case small = 1, big; indirect case other(Size); var next: Size { .big }
    static func of() -> Size { .big } }
  override init() { super.init() }
  convenience init?(x: Int) { self.init() } /* { /* nested */ */
  class func shared() -> Shelf { Shelf() }
  static func == (a: Shelf, b: Shelf) -> Bool { "\\(a.text("{"))" == #"""# }
  subscript(i: Int) -> Int { sizes[i] }
  func add<R>(
    _ tea: T,
    then done: @escaping () -> R = { fatalError() }
  ) async throws -> R
    where R: Keeper
  {
    return done()
  }
  deinit { stop() }
}
protocol Keeper: AnyObject { var count: Int { get }; func keep(_ tea: Tea) -> Bool
  init()
}
extension Keeper { func \`default\`() {} }
extension Shelf { struct Inner { func go() {} } }
extension Array where Element == Tea { func pour() {} }
extension [String: Tea] { var pots: Int { 1 } }
extension Array { func drink() {} }
struct Row: View { @State var a = 1; var body: some View { Text("a") }; func body(x: Int) {} }
struct Card: ViewModifier { func body(content: Content) -> some View { content } }
struct Plain { var body: Int { 1 } }
#if DEBUG
#Preview("Row") { Row() }
func debug() {}
#else
func debug() {}
#endif
let first = Shelf(), second = 2
var third: Int { first.worked }
actor Counter { nonisolated(unsafe) var a = 1; func up() { a += 1 } }
infix operator +++
func +++ (a: Int, b: Int) -> Int { a }
func wide() async -> Shelf<
  Tea
> {
  let a = 1
}
func last() -> [Int]
{ [1]
  .map { $0 }
}
`;
    const { symbols, problem } = readSwift('A.swift', parse(text));
    expect(problem).toBeUndefined();
    const lines = new Lines(text);
    const mine = symbols.map((s) => `${s.id} ${lines.offset(s.range.start)} ${lines.offset(s.range.end)}`);
    expect(symbols).toHaveLength(36);
    expect(
      scanSwift(text)
        .map((b) => `A.swift#${b.own} ${b.start} ${b.end}`)
        .sort(),
    ).toEqual(mine.sort());
  });
  it('reads around words for the compiler, and words newer than the grammar', async () => {
    const parse = await loadTree('swift', builtInAssets);
    const code = `struct A {
  #if os(iOS)
  func a() { if #available(iOS 17, *), ok { b() } }
  #elseif os(macOS)
  func c() {}
  #endif
  func d() throws(Oops) { if await e.isEmpty { return .success(()) } else if let f = try? await g() { print("#if \\(#function)") } }
  isolated deinit { _ = consume h }
}
`;
    const ready = readySwift(code);
    expect(ready).toHaveLength(code.length);
    expect(ready).not.toMatch(/#(if \(|elseif|endif|available)/);
    const tree = parse(code);
    expect(tree.problem).toBeUndefined();
    expect(readSwift('A.swift', tree).symbols.map((s) => s.name)).toEqual(['A', 'a', 'c', 'd', 'deinit']);
    // Both sides together make no sense here, so the first one counts.
    const halves = `func a() {\n  b()\n#if A\n    .c {\n#else\n    .d {\n#endif\n      e()\n    }\n}\nfunc f() {}`;
    expect(parse(halves).problem).toBeUndefined();
    expect(await boxesOf({ 'A.swift': halves })).toEqual(['function A.swift#a', 'function A.swift#f']);
    expect(parse('struct A {\n  func a() { let = }\n}').problem).toMatch(
      /^Line 2: this doesn't read as Swift/,
    );
  });
  it('reads the same whatever it read before', async () => {
    const parse = await loadTree('swift', builtInAssets);
    const code = 'let a = #"""#\nlet b = #"x"#\nfunc c() {}\n';
    const types = (text: string) => parse(text).root.children.map((node) => node.type);
    const before = types(code);
    // Text that never ends, like while someone is typing it.
    parse('let a = ###"b \\###(c');
    parse('let a = #"b \\#(c');
    expect(types(code)).toEqual(before);
    expect(before).toEqual(['property_declaration', 'property_declaration', 'function_declaration']);
  });
  it('keeps wires right while files change', async () => {
    const { write, wires } = readProject(files);
    await wires();
    await write({ 'App/More.swift': null });
    expect((await wires()).some((wire) => /More/.test(wire))).toBe(false);
    await write({ 'App/More.swift': files['App/More.swift'] });
    expect(await wires()).toEqual(await wiresOf(files));
  });
  it('gets through anything', async () => {
    for (const text of [
      '',
      'struct',
      'struct A {',
      'struct A: View { var body: some View {',
      'class A { func a( { a(). } }',
      'extension',
      'extension [',
      'enum A { case b(',
      '"""',
      '"\\(',
      '#if',
      '#else\n#endif\n#endif',
      '#if A\n#if B\n#else\nfunc a() {}',
      'func a() { teas.map { $0 }.first?.go(); if case .a(let b) = c { b() }; guard let x else { } }',
      'let a = a\nlet b = b.b\nstruct T: T { var t: T { t.t } }\nprotocol P: P {}\ntypealias U = U',
      'let a = 1, (b, c) = d, ',
      '/* /* */',
    ]) {
      const { service } = readProject({ 'A.swift': text });
      const graph = await service.get();
      expect(graph.files['A.swift']).toBeDefined();
      for (const id of Object.keys(graph.symbols)) await service.parts(id);
      expect(touchedSymbols('A.swift', '', text)).toBeInstanceOf(Array);
    }
  });
});
