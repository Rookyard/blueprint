import { describe, expect, it } from 'vitest';
import type { Part } from '../../shared';
import { luau } from './lua/luau';
import { boxesOf, readProject, wiresOf } from './testing';

const say = (parts: Part[], depth = 0): string[] =>
  parts.flatMap((part) => [
    `${'  '.repeat(depth)}${part.kind}: ${part.label}`,
    ...say(part.children, depth + 1),
  ]);

describe('Lua', () => {
  it('follows a game made with LÖVE, with names that every file sees', async () => {
    const files = {
      'main.lua': `Object = require 'lib.classic'
require 'player'
local map = require('map')
function love.load()
  player = Player(10, 20)
  player:move(1)
  map.draw()
  love.graphics.setColor(1, 1, 1)
  shake(3)
end
`,
      'player.lua': `Player = Entity:extend()
function Player:new(x, y)
  Player.super.new(self, x, y)
  self.gun = Gun(self)
end
function Player:move(by)
  self.gun:fire()
  self:touch()
end
`,
      'entity.lua':
        'Entity = Object:extend()\nfunction Entity:new(x, y) end\nfunction Entity:touch() shake(1) end\n',
      'gun.lua': 'Gun = Object:extend()\nfunction Gun:new(owner) end\nfunction Gun:fire() end\n',
      'map.lua':
        'local tiles = {}\nlocal function one(x) end\nfunction tiles.draw() one(1) end\nreturn tiles\n',
      'effects.lua': 'function shake(much) end\nlocal function one() end\n',
    };
    expect(await wiresOf(files)).toEqual([
      'entity.lua#Entity.touch calls effects.lua#shake',
      'main.lua#love.load calls effects.lua#shake',
      'main.lua#love.load calls map.lua#tiles.draw',
      'main.lua#love.load calls player.lua#Player.move',
      'main.lua#love.load creates player.lua#Player',
      'map.lua#tiles.draw calls map.lua#one',
      'player.lua#Player extends entity.lua#Entity',
      'player.lua#Player.move calls entity.lua#Entity.touch',
      'player.lua#Player.move calls gun.lua#Gun.fire',
      'player.lua#Player.new creates gun.lua#Gun',
    ]);
    const graph = await readProject(files).service.get();
    expect(graph.files['main.lua']?.imports.sort()).toEqual(['map.lua', 'player.lua']);
  });

  it('reads the Lua of Roblox, with its types, and finds modules by where they are in the game', async () => {
    const files = {
      'src/server/CartService.server.luau': `--!strict
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Cart = require(ReplicatedStorage:WaitForChild("Shared").Cart)
local Prices = require(script.Parent.Prices)
type Order = { name: string, price: number }

local function onBuy(player: Player, order: Order): (boolean, string?)
	local cart: Cart.Cart = Cart.new(player.Name)
	cart:Add(order.name, if order.price > 3 then Prices.high(order.price) else 1)
	for _, item: string in cart.items do
		if item == "" then continue end
		cart.count += 1
	end
	return true, \`{player.Name} has {cart:Total()}\`
end

ReplicatedStorage.Buy.OnServerInvoke = onBuy
`,
      'src/server/Prices.luau': `return {
	high = function(price: number): number return price * 2 end,
	low = function(price: number) return price end,
}
`,
      'src/shared/Shared/Cart.luau': `local Cart = {}
Cart.__index = Cart
export type Cart = typeof(setmetatable({} :: { items: { string } }, Cart))
function Cart.new(owner: string): Cart
	return setmetatable({ items = {}, owner = owner }, Cart)
end
function Cart.Add(self: Cart, name: string, price: number?)
	table.insert(self.items, name)
end
function Cart.Total(self: Cart): number return #self.items end
return Cart
`,
    };
    const project = readProject(files);
    expect(await project.wires()).toEqual([
      'src/server/CartService.server.luau uses src/server/CartService.server.luau#onBuy',
      'src/server/CartService.server.luau#onBuy calls src/server/Prices.luau#return.high',
      'src/server/CartService.server.luau#onBuy calls src/shared/Shared/Cart.luau#Cart.Add',
      'src/server/CartService.server.luau#onBuy calls src/shared/Shared/Cart.luau#Cart.new',
      'src/shared/Shared/Cart.luau#Cart.new creates src/shared/Shared/Cart.luau#Cart',
    ]);
    const graph = await project.service.get();
    expect(Object.values(graph.files).filter((file) => file.problem)).toEqual([]);
  });

  it('hides what only Luau knows without moving a letter, and leaves plain Lua as it is', () => {
    const text = 'local a: Map<string, { number }>? = if b then `x{c}` else (d :: any)\na ..= "::"\n';
    expect(luau(text)?.length).toBe(text.length);
    expect(luau(text)?.replace(/ +/g, ' ')).toBe('local a = b and "x{c}" or (d )\na = "::"\n');
    expect(
      luau('goto done\n::done::\nlocal t = { a = b:c(), d } -- a: b\nif x then y() else z() end\n'),
    ).toBeUndefined();
  });

  it('follows what a file returns, other names for a function, and tables in tables', async () => {
    const wires = await wiresOf({
      'lua/shop/init.lua': `local util = require('shop.util')
local round = require('shop.util').round
local M = {}
M.deep = { dig = function() M.go() end }
function M.go()
  util.plus(1)
  round(2)
  util.text.wide('a')
  M.deep.dig()
  string.format('%d', 1)
  unknown.go()
end
return M
`,
      'lua/shop/util.lua': `local function add(a) return a end
local text = { wide = function(s) return s end }
return { plus = add, text = text, round = function(n) return n end }
`,
      'lua/other.lua': 'local M = {}\nfunction M.go() end\nfunction M.round() end\nreturn M\n',
    });
    expect(wires).toEqual([
      'lua/shop/init.lua#M.deep.dig calls lua/shop/init.lua#M.go',
      'lua/shop/init.lua#M.go calls lua/shop/init.lua#M.deep.dig',
      'lua/shop/init.lua#M.go calls lua/shop/util.lua#add',
      'lua/shop/init.lua#M.go calls lua/shop/util.lua#return.round',
    ]);
  });

  it('finds what is worth a box', async () => {
    expect(
      await boxesOf({
        'a.lua':
          'local x = 1\nlocal MOST = 3\nlocal run = function() local function inner() end end\nlocal t = { 1, 2 }\nfunction t.go() end\n',
      }),
    ).toEqual(['value a.lua#MOST', 'function a.lua#run', 'function a.lua#t.go']);
  });

  it('takes a function apart', async () => {
    const project = readProject({
      'a.lua': `function Shelf:restock(orders, mailer)
  if #orders == 0 then
    error("Nothing to do")
  end
  local count = 0
  for i, order in ipairs(orders) do
    local tea = find_tea(order.name)
    if not tea then break end
    self.teas[#self.teas + 1] = tea
    count = count + 1
  end
  if count == 0 then
    return nil
  elseif count > 100 then
    warn_someone()
  else
    mailer:send(count)
  end
  repeat self:step() until self.done
  self.last = nil
  print("Added " .. count)
  return count
end
`,
    });
    expect(say(await project.service.parts('a.lua#Shelf.restock'))).toMatchInlineSnapshot(`
      [
        "input: Take orders and mailer",
        "error: Stop with an error if there are no orders",
        "step: Start with count at 0",
        "loop: For each order",
        "  step: Find the tea",
        "  check: Stop if there's no tea",
        "  step: Add tea to teas",
        "  step: Add 1 to count",
        "choice: Choose between 3 ways",
        "  choice: If count is 0",
        "  choice: If count is more than 100, warn the someone",
        "  choice: Otherwise, send the count",
        "loop: Repeat while it isn't done",
        "  step: Run step",
        "step: Remove last",
        "step: Print a message",
        "output: Give back count",
      ]
    `);
  });
});
