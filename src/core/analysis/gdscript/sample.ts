import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'project.godot': 'config_version=5\n\n[application]\nconfig/name="Tea"\n',
    'main.gd': `class_name Main
extends Node

func _ready() -> void:
	var shelf := Shelf.new()
	shelf.add(3)
	print(shelf.total())
`,
    'shelf.gd': `## Where the teas stand. There can be many.
class_name Shelf
extends RefCounted

var tins: Array[int] = []

## Puts one more on it.
func add(tin: int) -> void:
	if tin == 0:
		return
	tins.append(tin)

func total() -> int:
	return _sum(tins)

static func _sum(all: Array[int]) -> int:
	var found := 0
	for one in all:
		found += one
	return found
`,
  },
  boxes: {
    'main.gd#Main': { kind: 'class', name: 'Main', exported: true },
    'main.gd#Main._ready': { kind: 'method', parentId: 'main.gd#Main', exported: false },
    'shelf.gd#Shelf': {
      kind: 'class',
      doc: 'Where the teas stand.',
      signature: 'class Shelf extends RefCounted',
    },
    'shelf.gd#Shelf.add': {
      kind: 'method',
      doc: 'Puts one more on it.',
      params: [{ name: 'tin', type: 'int' }],
      returns: 'void',
      signature: 'func add(tin: int) -> void',
    },
    'shelf.gd#Shelf.total': { kind: 'method', returns: 'int' },
    'shelf.gd#Shelf._sum': { kind: 'method', exported: false },
  },
  wires: [
    'main.gd#Main._ready calls shelf.gd#Shelf.add',
    'main.gd#Main._ready calls shelf.gd#Shelf.total',
    'main.gd#Main._ready creates shelf.gd#Shelf',
    'shelf.gd#Shelf.total calls shelf.gd#Shelf._sum',
  ],
  edit: { path: 'shelf.gd', from: 'tin == 0', to: 'tin < 2', touched: ['Shelf.add'] },
  half: { path: 'shelf.gd', from: 'if tin == 0:', to: 'if tin == (:' },
  parts: {
    id: 'shelf.gd#Shelf.add',
    are: ['input: Take tin', 'check: Stop if tin is 0', 'step: Add tin to tins'],
  },
  many: (i, others) => ({
    path: `part${i % 40}/file${i}.gd`,
    text: `## Thing number ${i}.
class_name Thing${i}
extends Node

signal grown(by: int)
var id := "a"
var count := 0

func grow(by: int) -> int:
	count += by
	grown.emit(by)
	return _check()

func _check() -> int:
	if count > 3:
		return 0
	return count

static func make(size: int) -> Thing${i}:
	var own := Thing${i}.new()
	var seen := {}
${others.map((n) => `	var t${n}: Thing${n} = Thing${n}.make(size + 1)\n	seen[t${n}.id] = t${n}.count`).join('\n')}
	for value in seen.values():
		print(value, own.grow(value))
	return own
`,
  }),
};
