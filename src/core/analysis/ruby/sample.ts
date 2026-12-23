import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    Gemfile: "source 'https://rubygems.org'\n\ngem 'rake'\n",
    'lib/tea/shelf.rb': `# frozen_string_literal: true

require_relative 'numbers'

module Tea
  # Where the teas stand. There can be many.
  class Shelf
    MOST = 20

    attr_reader :tins

    def initialize
      @tins = []
    end

    # Puts one more on it.
    def add(tin)
      return if tin.zero?

      @tins << tin
    end

    def total
      [Numbers.sum(tins), MOST].min
    end
  end
end
`,
    'lib/tea/numbers.rb': `module Tea
  module Numbers
    def self.sum(all)
      all.reduce(0) { |sum, one| sum + one }
    end
  end
end
`,
    'bin/start.rb': `require_relative '../lib/tea/shelf'

def start
  shelf = Tea::Shelf.new
  shelf.add(3)
  puts shelf.total
end

start
`,
  },
  boxes: {
    'lib/tea/shelf.rb#Tea.Shelf': {
      kind: 'class',
      name: 'Shelf',
      doc: 'Where the teas stand.',
      signature: 'class Shelf',
    },
    'lib/tea/shelf.rb#Tea.Shelf.MOST': { kind: 'value' },
    'lib/tea/shelf.rb#Tea.Shelf.initialize': { kind: 'method' },
    'lib/tea/shelf.rb#Tea.Shelf.add': {
      kind: 'method',
      doc: 'Puts one more on it.',
      parentId: 'lib/tea/shelf.rb#Tea.Shelf',
      params: [{ name: 'tin' }],
      signature: 'def add(tin)',
    },
    'lib/tea/shelf.rb#Tea.Shelf.total': { kind: 'method', exported: true },
    'lib/tea/numbers.rb#Tea.Numbers': { kind: 'type', name: 'Numbers' },
    'lib/tea/numbers.rb#Tea.Numbers.sum': { kind: 'method', signature: 'def self.sum(all)' },
    'bin/start.rb#start': { kind: 'function' },
  },
  wires: [
    'bin/start.rb calls bin/start.rb#start',
    'bin/start.rb#start calls lib/tea/shelf.rb#Tea.Shelf.add',
    'bin/start.rb#start calls lib/tea/shelf.rb#Tea.Shelf.total',
    'bin/start.rb#start creates lib/tea/shelf.rb#Tea.Shelf',
    'lib/tea/shelf.rb#Tea.Shelf.total calls lib/tea/numbers.rb#Tea.Numbers.sum',
    'lib/tea/shelf.rb#Tea.Shelf.total uses lib/tea/shelf.rb#Tea.Shelf.MOST',
  ],
  edit: { path: 'lib/tea/shelf.rb', from: 'tin.zero?', to: 'tin.negative?', touched: ['Shelf#add'] },
  half: { path: 'lib/tea/shelf.rb', from: '      return if tin.zero?', to: '      return if tin.zero?(' },
  parts: {
    id: 'lib/tea/shelf.rb#Tea.Shelf.add',
    are: ['input: Take tin', 'check: Stop if tin is 0', 'step: Add tin to tins'],
  },
  many: (i, others) => ({
    path: `app/models/part${i % 40}/thing${i}.rb`,
    text: `module Part${i % 40}
  # Thing number ${i}.
  class Thing${i} < ApplicationRecord
    belongs_to :owner
    attr_reader :count

    def self.make(count)
      own = new('a', count)
      seen = {}
      ${others.map((n) => `t${n} = Part${n % 40}::Thing${n}.make(count + 1)\n      seen['a'] = t${n}.grow(2)`).join('\n      ')}
      seen.each do |name, value|
        puts "#{name} #{own.grow(value)}"
      end
      own
    end

    def grow(by)
      @count += by
      check
    end

    private

    def check
      return 0 if @count > 3

      @count
    end
  end
end
`,
  }),
};
