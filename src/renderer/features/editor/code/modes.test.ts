import { describe, expect, it } from 'vitest';
import { loadLanguage } from './languages';
import { parse, toLines } from './tokens';

/** Every piece with a color, as `keyword def`. */
async function colored(path: string, code: string): Promise<string[]> {
  const support = await loadLanguage(path);
  if (!support) throw new Error(`Nothing colors ${path}.`);
  const lines = toLines(code, parse(code, support).tree);
  expect(lines.map((line) => line.map((piece) => piece.text).join('')).join('\n')).toBe(code);
  return lines.flat().flatMap(({ look, text }) => (look ? [`${look.replace('c-', '')} ${text.trim()}`] : []));
}

describe('colors made here', () => {
  it('knows Elixir', async () => {
    const seen = await colored(
      'lib/a.ex',
      'defmodule Shop do\n  @doc """\n  Adds one.\n  """\n  def add!(cart, tea: tea) do # more\n    {:ok, ~s(a)}\n    if nil, do: "a"\n  end\nend\n',
    );
    for (const one of [
      'keyword defmodule',
      'type Shop',
      'string Adds one.',
      'function add!',
      'comment # more',
      'number :ok',
      'string ~s(a)',
      'string "a"',
    ])
      expect(seen).toContain(one);
  });
  it('knows Zig', async () => {
    const seen = await colored(
      'src/a.zig',
      'const std = @import("std"); // more\npub fn add(a: u32) !void {\n    const t = Tea{ .name = "\\"x" };\n    return go(null, 0xff);\n}\n',
    );
    for (const one of [
      'keyword const',
      'function @import',
      'string "std"',
      'comment // more',
      'function add!',
      'type u32',
      'type Tea',
      'property .name',
      'function go',
      'number null',
      'number 0xff',
    ])
      expect(seen).toContain(one);
  });
  it('knows GDScript', async () => {
    const seen = await colored(
      'player.gd',
      'extends Node\n@onready var a: int = $Cart/Tea\n## Shows it.\nfunc _ready() -> void:\n\tprint("""a\nb""", true)\n\tif a: pass\n',
    );
    for (const one of [
      'keyword extends',
      'type Node',
      'keyword @onready',
      'type int',
      'string $Cart/Tea',
      'comment ## Shows it.',
      'function _ready',
      'function print',
      'string b"""',
      'number true',
      'keyword pass',
    ])
      expect(seen).toContain(one);
  });
});
