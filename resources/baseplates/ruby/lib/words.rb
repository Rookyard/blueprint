# frozen_string_literal: true

module Words
  def self.split(text)
    text.downcase.scan(/[[:alnum:]']+/)
  end

  # Every word and how often it's there, the most used first.
  def self.count(text)
    split(text).tally.sort_by { |word, count| [-count, word] }
  end
end
