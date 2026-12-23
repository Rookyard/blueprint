defmodule Words do
  @moduledoc "Counts the words in a text."

  @doc "Every word and how often it's there, the most used first."
  def count(text) do
    text
    |> split()
    |> Enum.frequencies()
    |> Enum.sort_by(fn {word, count} -> {-count, word} end)
  end

  defp split(text) do
    Regex.scan(~r/[\p{L}\p{N}']+/u, String.downcase(text)) |> List.flatten()
  end
end
