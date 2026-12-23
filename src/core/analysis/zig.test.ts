import { describe, expect, it } from 'vitest';
import type { Part } from '../../shared';
import { readProject, wiresOf } from './testing';

const shop = {
  'build.zig': `const std = @import("std");
pub fn build(b: *std.Build) void {
    const tea_mod = b.createModule(.{ .root_source_file = b.path("src/tea.zig") });
    const exe = b.addExecutable(.{ .name = "shop", .root_module = tea_mod });
    exe.root_module.addImport("tea", tea_mod);
}
`,
  'src/main.zig': `const std = @import("std");
const shop = @import("root.zig");
const Tea = @import("tea").Tea;
const Cart = shop.Cart;
const print = std.debug.print;

pub fn main() !void {
    var gpa = std.heap.GeneralPurposeAllocator(.{}){};
    const allocator = gpa.allocator();
    var cart = try Cart.init(allocator, "Sam");
    defer cart.deinit();
    try cart.add(Tea{ .name = "Sencha", .kind = .green });
    try cart.add(Tea.named("Assam"));
    print("{d}\\n", .{cart.total()});
    const list = shop.List(Tea).init(allocator);
    list.push(3) catch |err| {
        std.log.err("no", .{});
        return err;
    };
    if (cart.cheapest()) |tea| _ = tea.price() else return error.Nothing;
}

test "adds up" {
    try std.testing.expect(Tea.named("a").price() == 3);
}
`,
  'src/root.zig': `pub const Cart = @import("Cart.zig");
pub fn List(comptime T: type) type {
    return struct {
        items: []T,
        const Me = @This();
        pub fn init(allocator: std.mem.Allocator) Me {
            return .{ .items = allocator.alloc(T, 0) };
        }
        pub fn push(me: *Me, item: T) !void {
            me.grow();
            _ = item;
        }
        fn grow(_: *Me) void {}
    };
}
`,
  'src/Cart.zig': `//! What someone wants to buy.
const std = @import("std");
const Self = @This();
const tea_file = @import("tea.zig");
const Tea = tea_file.Tea;

teas: std.ArrayList(Tea),
owner: []const u8,
best: ?*Tea = null,

const most: usize = 20;
pub const Error = error{ Full, Empty };

pub fn init(allocator: std.mem.Allocator, owner: []const u8) !Self {
    return Self{ .teas = std.ArrayList(Tea).init(allocator), .owner = owner };
}
/// Puts one more in.
pub fn add(self: *Self, tea: Tea) Error!void {
    if (self.teas.items.len >= most) return error.Full;
    self.teas.append(tea) catch return error.Full;
}
pub fn deinit(self: *Self) void {
    self.teas.deinit();
}
pub fn total(self: Self) u32 {
    var sum: u32 = 0;
    for (self.teas.items, 0..) |tea, i| {
        _ = i;
        sum += tea.price();
    }
    return sum + tea_file.shipping(sum);
}
pub fn cheapest(self: Self) ?Tea {
    return self.teas.getLastOrNull();
}
`,
  'src/tea.zig': `pub const Kind = enum(u8) {
    green,
    black,
    pub fn heat(kind: Kind) u32 {
        return switch (kind) {
            .green => 70,
            .black => 95,
        };
    }
};
pub const Tea = struct {
    name: []const u8,
    kind: Kind = .black,
    pub fn named(name: []const u8) Tea {
        return .{ .name = name };
    }
    pub fn price(tea: Tea) u32 {
        return if (tea.kind.heat() > 80) 3 else 2;
    }
};
pub fn shipping(sum: u32) u32 {
    return if (sum > 20) 0 else 5;
}
extern "c" fn puts([*:0]const u8) c_int;
`,
};

describe('Zig', () => {
  it('reads types that are values, files that are types and functions that make types', async () => {
    const graph = await readProject(shop).service.get();
    for (const file of Object.values(graph.files)) expect(file.problem, file.path).toBeUndefined();
    const boxes = Object.values(graph.symbols)
      .filter((box) => box.path !== 'build.zig' && box.kind !== 'file')
      .map((box) => `${box.kind} ${box.id.replace('src/', '')}`);
    expect(boxes.sort()).toMatchInlineSnapshot(`
      [
        "class Cart.zig#Cart",
        "class root.zig#List",
        "class tea.zig#Tea",
        "function main.zig#main",
        "function tea.zig#shipping",
        "method Cart.zig#Cart.add",
        "method Cart.zig#Cart.cheapest",
        "method Cart.zig#Cart.deinit",
        "method Cart.zig#Cart.init",
        "method Cart.zig#Cart.total",
        "method root.zig#List.grow",
        "method root.zig#List.init",
        "method root.zig#List.push",
        "method tea.zig#Kind.heat",
        "method tea.zig#Tea.named",
        "method tea.zig#Tea.price",
        "type Cart.zig#Cart.Error",
        "type tea.zig#Kind",
        "value Cart.zig#Cart.most",
      ]
    `);
    expect(graph.symbols['src/Cart.zig#Cart']?.name).toBe('Cart');
    expect(graph.symbols['src/Cart.zig#Cart.add']?.parentId).toBe('src/Cart.zig#Cart');
  });

  it('follows imports, names for other names, modules of the build and what a list holds', async () => {
    const wires = (await wiresOf(shop)).map((wire) => wire.replaceAll('src/', ''));
    expect(wires).toMatchInlineSnapshot(`
      [
        "Cart.zig#Cart.add uses Cart.zig#Cart.most",
        "Cart.zig#Cart.init creates Cart.zig#Cart",
        "Cart.zig#Cart.total calls tea.zig#Tea.price",
        "Cart.zig#Cart.total calls tea.zig#shipping",
        "main.zig calls tea.zig#Tea.named",
        "main.zig calls tea.zig#Tea.price",
        "main.zig#main calls Cart.zig#Cart.add",
        "main.zig#main calls Cart.zig#Cart.cheapest",
        "main.zig#main calls Cart.zig#Cart.deinit",
        "main.zig#main calls Cart.zig#Cart.init",
        "main.zig#main calls Cart.zig#Cart.total",
        "main.zig#main calls root.zig#List.init",
        "main.zig#main calls root.zig#List.push",
        "main.zig#main calls tea.zig#Tea.named",
        "main.zig#main calls tea.zig#Tea.price",
        "main.zig#main creates root.zig#List",
        "main.zig#main creates tea.zig#Tea",
        "root.zig#List.push calls root.zig#List.grow",
        "tea.zig#Tea.price calls tea.zig#Kind.heat",
      ]
    `);
  });

  it('says a function in plain words', async () => {
    const { service } = readProject(shop);
    await service.get();
    const said = (parts: Part[], deep = ''): string[] =>
      parts.flatMap((part) => [`${deep}${part.label}`, ...said(part.children, `${deep}  `)]);
    expect(said(await service.parts('src/main.zig#main'))).toMatchInlineSnapshot(`
      [
        "Work out gpa and allocator",
        "  Start with no gpa",
        "  Work out allocator",
        "Make cart from "Sam"",
        "Either way, run deinit",
        "Add tea to cart",
        "Add to cart",
        "Print a message",
        "Make list",
        "Add 3 to list",
        "If that fails, log an error",
        "  Log an error",
        "  Give back err",
        "Depending on whether cheapest says yes",
        "  If cheapest says yes, run price",
        "  Otherwise, stop with an error",
      ]
    `);
    expect(said(await service.parts('src/Cart.zig#Cart.total'))).toMatchInlineSnapshot(`
      [
        "Start with sum at 0",
        "For each tea",
        "  Add to sum",
        "Work out the result from sum",
      ]
    `);
    expect(said(await service.parts('src/tea.zig#Kind.heat'))).toMatchInlineSnapshot(`
      [
        "Take kind",
        "Choose by kind",
        "  When it's green: give back 70",
        "  When it's black: give back 95",
      ]
    `);
  });
});
