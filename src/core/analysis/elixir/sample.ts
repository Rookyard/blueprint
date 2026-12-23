import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'mix.exs': 'defmodule Tea.MixProject do\nend\n',
    'lib/main.ex': `defmodule Tea.Main do
  alias Tea.Shelf

  def start do
    shelf = Shelf.add(%Shelf{}, 3)
    IO.puts(Shelf.total(shelf))
  end
end
`,
    'lib/shelf.ex': `defmodule Tea.Shelf do
  @moduledoc """
  Where the teas stand. There can be many.
  """
  defstruct tins: []

  @doc "Puts one more on it."
  @spec add(t, integer) :: t
  def add(shelf, tin) do
    if tin == 0 do
      raise "Nothing to add"
    end

    %{shelf | tins: [tin | shelf.tins]}
  end

  def total(shelf), do: sum(shelf.tins, 0)

  defp sum([], all), do: all
  defp sum([first | rest], all), do: sum(rest, all + first)
end
`,
  },
  boxes: {
    'mix.exs#Tea.MixProject': { kind: 'class' },
    'lib/main.ex#Tea.Main': { kind: 'class', name: 'Tea.Main', exported: true },
    'lib/main.ex#Tea.Main.start': { kind: 'method', parentId: 'lib/main.ex#Tea.Main' },
    'lib/shelf.ex#Tea.Shelf': { kind: 'class', doc: 'Where the teas stand.' },
    'lib/shelf.ex#Tea.Shelf.add': {
      kind: 'method',
      doc: 'Puts one more on it.',
      params: [{ name: 'shelf' }, { name: 'tin' }],
      signature: 'def add(shelf, tin) :: t',
    },
    'lib/shelf.ex#Tea.Shelf.total': { kind: 'method', exported: true },
    'lib/shelf.ex#Tea.Shelf.sum': { kind: 'method', exported: false },
  },
  wires: [
    'lib/main.ex#Tea.Main.start calls lib/shelf.ex#Tea.Shelf.add',
    'lib/main.ex#Tea.Main.start calls lib/shelf.ex#Tea.Shelf.total',
    'lib/main.ex#Tea.Main.start creates lib/shelf.ex#Tea.Shelf',
    'lib/shelf.ex#Tea.Shelf.total calls lib/shelf.ex#Tea.Shelf.sum',
  ],
  edit: { path: 'lib/shelf.ex', from: 'tin == 0', to: 'tin < 2', touched: ['Tea.Shelf.add'] },
  half: { path: 'lib/shelf.ex', from: 'if tin == 0 do', to: 'if tin == ) do' },
  parts: {
    id: 'lib/shelf.ex#Tea.Shelf.add',
    are: [
      'input: Take shelf and tin',
      'error: Stop with an error if tin is 0',
      'output: Update the shelf and give it back',
    ],
  },
  many: (i, others) => ({
    path: `lib/part${i % 40}/file${i}.ex`,
    text: `defmodule Tea.Part${i % 40}.File${i} do
  @moduledoc "Thing number ${i}."
${others.map((n) => `  alias Tea.Part${n % 40}.File${n}`).join('\n')}
  defstruct id: nil, count: 0

  @spec grow(map, integer) :: integer
  def grow(%__MODULE__{count: count} = thing, by) when by > 0 do
    check(%{thing | count: count + by})
  end

  def grow(thing, _by), do: check(thing)

  defp check(%{count: count}) do
    if count > 3, do: 0, else: count
  end

  def make(count) do
    own = %__MODULE__{id: "a", count: count}
    seen = %{}
    ${others.map((n) => `t${n} = File${n}.make(count + 1)\n    seen = Map.put(seen, t${n}.id, t${n}.count)`).join('\n    ')}
    for {name, value} <- seen, do: IO.puts("#{name} #{grow(own, value)}")
    own
  end
end
`,
  }),
};
