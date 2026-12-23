# frozen_string_literal: true

require 'minitest/autorun'
require_relative '../lib/words'

class WordsTest < Minitest::Test
  def test_the_most_used_word_comes_first
    words = Words.count('The boat, the tide and the boat')
    assert_equal [['the', 3], ['boat', 2]], words.first(2)
  end
end
