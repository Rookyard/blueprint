defmodule Main do
  @moduledoc "Prints the three words used most."

  def run(text \\ "The boat, the tide and the boat") do
    text |> report() |> IO.puts()
  end

  def report(text) do
    Words.count(text)
    |> Enum.take(3)
    |> Enum.map_join("\n", fn {word, count} -> "#{String.pad_trailing(word, 12)} #{count}" end)
  end
end
