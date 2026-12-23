import { describe, expect, it } from 'vitest';
import { builtInAssets } from './assets';
import { readGo } from './go/read';
import { scanGo } from './go/scan';
import { loadTree } from './load';
import { boxesOf, readProject, wiresOf } from './testing';
import { Lines } from './text';
import { touchedSymbols } from './touched';

const files = {
  'go.mod': 'module example.com/shop\n\ngo 1.24\n',
  'main.go': `package main

import (
	"fmt"

	"example.com/shop/tea"
	store "example.com/shop/internal/store"
)

var shelf = tea.NewShelf()

func main() {
	db := store.Open("teas.db")
	defer db.Close()
	for _, t := range shelf.All() {
		fmt.Println(t.Label())
	}
	run(db)
	handle(show)
}

func run(s tea.Keeper) { s.Keep(&tea.Tea{Name: "Oolong"}) }
func show()            {}
func handle(f func())  { f() }
`,
  'tea/tea.go': `// Package tea has teas.
package tea

// Tea is one kind of tea. It has more.
type Tea struct {
	Name string
	Base
}

// Keeper keeps teas.
type Keeper interface {
	Keep(t *Tea) error
}

type Base struct{ strength int }

func (b Base) Strong() bool { return b.strength > 3 }

func (t *Tea) Label() string {
	if t.Strong() {
		return title(t.Name)
	}
	return t.Name
}
`,
  'tea/shelf.go': `package tea

type List[T any] struct{ items []T }

func (l *List[E]) Add(item E) { l.items = append(l.items, item) }
func (l *List[E]) First() E    { return l.items[0] }

type Shelf struct {
	teas *List[*Tea]
	by   map[string]*Tea
}

func NewShelf() *Shelf {
	s := &Shelf{teas: new(List[*Tea])}
	s.teas.Add(&Tea{Name: "Mint"})
	return s
}

func (s *Shelf) All() []*Tea {
	s.teas.First().Label()
	if t, ok := s.by["mint"]; ok {
		t.Label()
	}
	return s.teas.items
}

func title(s string) string { return s }
`,
  'internal/store/store.go': `package store

import "example.com/shop/tea"

type Store struct{ kept int }

func Open(path string) *Store { return &Store{} }

func (s *Store) Close() error { return nil }

func (s *Store) Keep(t *tea.Tea) error {
	title := func(x *tea.Tea) string { return x.Label() }
	_ = title(t)
	return nil
}
`,
};

describe('Go', () => {
  it('says in the graph which language a file is in', async () => {
    const graph = await readProject({
      'a.go': 'package a\n',
      'B.java': 'class B {}\n',
      'c.txt': '',
    }).service.get();
    const said = Object.values(graph.files).map((f) => [f.path, f.language]);
    expect(said).toEqual([
      ['B.java', 'java'],
      ['a.go', 'go'],
    ]);
  });
  it('finds boxes', async () => {
    expect(await boxesOf({ 'tea.go': files['tea/tea.go'] })).toEqual([
      'class tea.go#Tea',
      'type tea.go#Keeper',
      'class tea.go#Base',
      'method tea.go#Base.Strong',
      'method tea.go#Tea.Label',
    ]);
    const graph = await readProject(files).service.get();
    expect(graph.symbols['tea/tea.go#Tea']).toMatchObject({
      doc: 'Tea is one kind of tea.',
      signature: 'type Tea struct',
      exported: true,
      range: { start: { line: 5, column: 0 }, end: { line: 8, column: 1 } },
    });
    expect(graph.symbols['tea/tea.go#Tea.Label']).toMatchObject({
      parentId: 'tea/tea.go#Tea',
      signature: 'Label() string',
      returns: 'string',
    });
    expect(graph.files['main.go']).toMatchObject({
      imports: ['tea/shelf.go', 'tea/tea.go', 'internal/store/store.go'],
      packages: ['fmt'],
    });
  });
  it('follows calls across files and packages', async () => {
    expect(await wiresOf(files)).toEqual([
      'internal/store/store.go#Open creates internal/store/store.go#Store',
      'internal/store/store.go#Store.Keep calls tea/tea.go#Tea.Label',
      'main.go#main calls internal/store/store.go#Open',
      'main.go#main calls internal/store/store.go#Store.Close',
      'main.go#main calls main.go#handle',
      'main.go#main calls main.go#run',
      'main.go#main calls tea/shelf.go#Shelf.All',
      'main.go#main calls tea/tea.go#Tea.Label',
      'main.go#main uses main.go#show',
      'main.go#run calls internal/store/store.go#Store.Keep ?',
      'main.go#run creates tea/tea.go#Tea',
      'main.go#shelf calls tea/shelf.go#NewShelf',
      'tea/shelf.go#NewShelf calls tea/shelf.go#List.Add',
      'tea/shelf.go#NewShelf creates tea/shelf.go#List',
      'tea/shelf.go#NewShelf creates tea/shelf.go#Shelf',
      'tea/shelf.go#NewShelf creates tea/tea.go#Tea',
      'tea/shelf.go#Shelf.All calls tea/shelf.go#List.First',
      'tea/shelf.go#Shelf.All calls tea/tea.go#Tea.Label',
      'tea/tea.go#Tea extends tea/tea.go#Base',
      'tea/tea.go#Tea.Label calls tea/shelf.go#title',
      'tea/tea.go#Tea.Label calls tea/tea.go#Base.Strong',
    ]);
  });
  it('takes functions apart', async () => {
    const { service } = readProject({
      'load.go': `package main

func (s *Server) Load(path string) (*Config, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", path, err)
	}
	var config Config
	if err := json.Unmarshal(data, &config); err != nil {
		return nil, err
	}
	for _, host := range config.Hosts {
		s.hosts = append(s.hosts, host)
	}
	if _, ok := s.known[path]; !ok {
		return nil, errors.New("nobody knows that one")
	}
	go s.watch(path)
	return &config, nil
}
`,
    });
    const parts = await service.parts('load.go#Server.Load');
    expect(parts.map((p) => `${p.kind}: ${p.label}`)).toEqual([
      'input: Take path',
      'step: Read the file',
      'error: If that fails, stop with an error',
      'step: Make room for config',
      'step: Read the JSON',
      'error: If that fails, stop with an error',
      'loop: For each host',
      'error: Stop with an error if known has no path',
      'step: In the background, watch the path',
      'output: Give back config',
    ]);
  });
  it('keeps up with changes', async () => {
    const { service, write } = readProject(files);
    await service.get();
    const shelf = files['tea/shelf.go'];
    const [first] = await write({ 'tea/shelf.go': shelf.replace('return s }', 'return s + "!" }') });
    expect(Object.keys(first?.wires ?? {})).toEqual([]);
    expect(Object.keys(first?.symbols ?? {})).toEqual(['tea/shelf.go#title']);
    await write({ 'tea/shelf.go': shelf.replace('func title', 'func name') });
    let graph = await service.get();
    expect(graph.wires['tea/tea.go#Tea.Label>tea/shelf.go#title>calls']).toBeUndefined();
    await write({ 'tea/shelf.go': shelf, 'go.mod': 'module example.com/other\n' });
    graph = await service.get();
    expect(graph.wires['tea/tea.go#Tea.Label>tea/shelf.go#title>calls']).toBeDefined();
    expect(graph.wires['main.go#main>tea/shelf.go#Shelf.All>calls']).toBeUndefined();
    await write({ 'tea/shelf.go': `${shelf}\nfunc broken( {\n` });
    graph = await service.get();
    expect(graph.files['tea/shelf.go']?.problem).toMatch(/^Line \d+: this doesn't read as Go/);
    expect(graph.symbols['tea/shelf.go#title']).toBeDefined();
  });
  it('knows which files are for which computer', async () => {
    const open = (system: string) => `package main\n\nfunc open() { ${system}() }\nfunc ${system}() {}\n`;
    expect(
      await wiresOf({
        'main.go': 'package main\n\nfunc main() { open() }',
        'open_windows.go': open('start'),
        'open_unix.go': `//go:build !windows\n\n${open('run')}`,
        'open_plan9.go': open('never'),
        'use_linux.go': 'package main\n\nfunc use() { open() }',
      }),
    ).toEqual([
      'main.go#main calls open_unix.go#open ?',
      'main.go#main calls open_windows.go#open ?',
      'open_plan9.go#open calls open_plan9.go#never',
      'open_unix.go#open calls open_unix.go#run',
      'open_windows.go#open calls open_windows.go#start',
      'use_linux.go#use calls open_unix.go#open',
    ]);
  });
  it('finds what a change touched, without a parser', () => {
    const text = files['tea/shelf.go'];
    const say = (after: string) => touchedSymbols('a.go', text, after).map((t) => `${t.change} ${t.name}`);
    expect(say(text.replace('"Mint"', '"Rose"'))).toEqual(['changed NewShelf']);
    expect(say(text.replace('First()', 'Last()'))).toEqual(['added List.Last', 'removed List.First']);
    expect(say(text.replace(/\n\n/g, '\n\n\n'))).toEqual([]);
    expect(say(text.replace('return s }', 'return `}\n}` }'))).toEqual(['changed title']);
  });
  it('finds the same boxes as the parser', async () => {
    const parse = await loadTree('go', builtInAssets);
    const text = `package a

// One.
var a, _ = 1, 2 // here
var (
	b = map[string]int{
		"x": 1,
	}
	c, d int
)

type (
	Tea struct{ x int }
	Tin interface{ Open() }
)
type Fn func(a int) (b int)

func (t *Tea) Pour(in ...string) (out string, err error) { return "}", nil }
func (Tin2[K, V]) X() {}
func First[T any, L ~[]T](list L) T { return list[0] }
func init() {}
func init() {}
func _() {}
`;
    const { symbols } = readGo('a.go', parse(text));
    const lines = new Lines(text);
    expect(scanGo(text).map((b) => `a.go#${b.own} ${b.start} ${b.end}`)).toEqual(
      symbols.map((s) => `${s.id} ${lines.offset(s.range.start)} ${lines.offset(s.range.end)}`),
    );
  });
  it('gets through anything', async () => {
    for (const text of [
      '',
      'package',
      'package a\nfunc (',
      'type T struct {',
      'package a\nfunc a() { a(). }',
      '`',
    ]) {
      const { service } = readProject({ 'a.go': text });
      const graph = await service.get();
      expect(graph.files['a.go']).toBeDefined();
      for (const id of Object.keys(graph.symbols)) await service.parts(id);
      expect(touchedSymbols('a.go', '', text)).toBeInstanceOf(Array);
    }
  });
});
