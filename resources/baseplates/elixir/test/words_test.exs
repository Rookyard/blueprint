defmodule WordsTest do
  use ExUnit.Case

  test "the most used word comes first" do
    words = Words.count("The boat, the tide and the boat")
    assert Enum.take(words, 2) == [{"the", 3}, {"boat", 2}]
  end
end
