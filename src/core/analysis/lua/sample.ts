import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'main.lua': `local Shelf = require("tea.shelf")

local function start()
  local shelf = Shelf.new()
  shelf:add(3)
  print(shelf:total())
end

start()
`,
    'tea/shelf.lua': `local numbers = require("tea.numbers")

--- Where the teas stand. There can be many.
local Shelf = {}
Shelf.__index = Shelf

function Shelf.new()
  local self = setmetatable({}, Shelf)
  self.tins = {}
  return self
end

--- Puts one more on it.
function Shelf:add(tin)
  if tin == 0 then
    return
  end
  table.insert(self.tins, tin)
end

function Shelf:total()
  return numbers.sum(self.tins)
end

return Shelf
`,
    'tea/numbers.lua': `local M = {}
local MOST = 20

function M.sum(all)
  local sum = 0
  for _, one in ipairs(all) do
    sum = sum + one
  end
  return math.min(sum, MOST)
end

return M
`,
  },
  boxes: {
    'main.lua#start': { kind: 'function', exported: false, signature: 'local function start()' },
    'tea/shelf.lua#Shelf': { kind: 'class', doc: 'Where the teas stand.', signature: 'local Shelf' },
    'tea/shelf.lua#Shelf.new': { kind: 'method', parentId: 'tea/shelf.lua#Shelf' },
    'tea/shelf.lua#Shelf.add': {
      kind: 'method',
      doc: 'Puts one more on it.',
      params: [{ name: 'tin', optional: true }],
      signature: 'function Shelf:add(tin)',
    },
    'tea/shelf.lua#Shelf.total': { kind: 'method', name: 'total' },
    'tea/numbers.lua#MOST': { kind: 'value', exported: false },
    'tea/numbers.lua#M.sum': { kind: 'function', name: 'sum', exported: true },
  },
  wires: [
    'main.lua calls main.lua#start',
    'main.lua#start calls tea/shelf.lua#Shelf.add',
    'main.lua#start calls tea/shelf.lua#Shelf.new',
    'main.lua#start calls tea/shelf.lua#Shelf.total',
    'tea/numbers.lua#M.sum uses tea/numbers.lua#MOST',
    'tea/shelf.lua#Shelf.new creates tea/shelf.lua#Shelf',
    'tea/shelf.lua#Shelf.total calls tea/numbers.lua#M.sum',
  ],
  edit: { path: 'tea/shelf.lua', from: 'tin == 0', to: 'tin < 2', touched: ['Shelf.add'] },
  half: { path: 'tea/shelf.lua', from: 'if tin == 0 then', to: 'if tin == (' },
  parts: {
    id: 'tea/shelf.lua#Shelf.add',
    are: ['input: Take tin', 'check: Stop if tin is 0', 'step: Add tin to tins'],
  },
  many: (i, others) => ({
    path: `src/part${i % 40}/thing${i}.lua`,
    text: `${others.map((n) => `local Thing${n} = require("src.part${n % 40}.thing${n}")`).join('\n')}

--- Thing number ${i}.
local Thing${i} = {}
Thing${i}.__index = Thing${i}

function Thing${i}.new(id, count)
  local self = setmetatable({ id = id, count = count }, Thing${i})
  return self
end

function Thing${i}.make(count)
  local own = Thing${i}.new("a", count)
  local seen = {}
  ${others.map((n) => `local t${n} = Thing${n}.new("a", count + 1)\n  seen.a = t${n}:grow(2)`).join('\n  ')}
  for name, value in pairs(seen) do
    print(name, own:grow(value))
  end
  return own
end

function Thing${i}:grow(by)
  self.count = self.count + by
  return self:check()
end

function Thing${i}:check()
  if self.count > 3 then
    return 0
  end
  return self.count
end

return Thing${i}
`,
  }),
};
