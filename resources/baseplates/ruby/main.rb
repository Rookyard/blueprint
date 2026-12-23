# frozen_string_literal: true

require_relative 'lib/words'

def report(text)
  Words.count(text).first(3).map { |word, count| format('%-12s %d', word, count) }.join("\n")
end

puts report(ARGV.empty? ? 'The boat, the tide and the boat' : ARGV.join(' '))
