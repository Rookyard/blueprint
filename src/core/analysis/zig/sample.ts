import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'src/main.zig': `const std = @import("std");
const Shelf = @import("shelf.zig").Shelf;

pub fn main() !void {
    var shelf = Shelf.init(std.heap.page_allocator);
    try shelf.add(3);
    std.debug.print("{d}", .{shelf.total()});
}
`,
    'src/shelf.zig': `const std = @import("std");

/// Where the teas stand. There can be many.
pub const Shelf = struct {
    tins: std.ArrayList(u32),

    pub fn init(allocator: std.mem.Allocator) Shelf {
        return .{ .tins = std.ArrayList(u32).init(allocator) };
    }

    /// Puts one more on it.
    pub fn add(self: *Shelf, tin: u32) !void {
        if (tin == 0) {
            return error.Empty;
        }
        try self.tins.append(tin);
    }

    pub fn total(self: Shelf) u32 {
        return sum(self.tins.items);
    }
};

fn sum(all: []const u32) u32 {
    var found: u32 = 0;
    for (all) |one| found += one;
    return found;
}
`,
  },
  boxes: {
    'src/main.zig#main': { kind: 'function', exported: true, returns: '!void' },
    'src/shelf.zig#Shelf': {
      kind: 'class',
      doc: 'Where the teas stand.',
      signature: 'pub const Shelf = struct',
    },
    'src/shelf.zig#Shelf.init': { kind: 'method', parentId: 'src/shelf.zig#Shelf' },
    'src/shelf.zig#Shelf.add': {
      kind: 'method',
      doc: 'Puts one more on it.',
      params: [{ name: 'tin', type: 'u32' }],
    },
    'src/shelf.zig#Shelf.total': { kind: 'method', returns: 'u32' },
    'src/shelf.zig#sum': { kind: 'function', exported: false },
  },
  wires: [
    'src/main.zig#main calls src/shelf.zig#Shelf.add',
    'src/main.zig#main calls src/shelf.zig#Shelf.init',
    'src/main.zig#main calls src/shelf.zig#Shelf.total',
    'src/shelf.zig#Shelf.total calls src/shelf.zig#sum',
  ],
  edit: { path: 'src/shelf.zig', from: 'tin == 0', to: 'tin < 2', touched: ['Shelf.add'] },
  half: { path: 'src/shelf.zig', from: 'if (tin == 0) {', to: 'if (tin == 0 {' },
  parts: {
    id: 'src/shelf.zig#Shelf.add',
    are: ['input: Take tin', 'error: Stop with an error if tin is 0', 'step: Add tin to tins'],
  },
  many: (i, others) => ({
    path: `src/part${i % 40}/file${i}.zig`,
    text: `const std = @import("std");
${others.map((n) => `const file${n} = @import("../part${n % 40}/file${n}.zig");\nconst Thing${n} = file${n}.Thing${n};`).join('\n')}

/// Thing number ${i}.
pub const Thing${i} = struct {
    id: []const u8,
    count: u32 = 0,
    const Self = @This();

    pub fn grow(self: *Self, by: u32) u32 {
        self.count += by;
        return self.check();
    }
    fn check(self: Self) u32 {
        return if (self.count > 3) 0 else self.count;
    }
};

pub fn make${i}(allocator: std.mem.Allocator, count: u32) !Thing${i} {
    var own = Thing${i}{ .id = "a", .count = count };
    var seen = std.StringHashMap(u32).init(allocator);
    defer seen.deinit();
    ${others.map((n) => `const t${n}: Thing${n} = try file${n}.make${n}(allocator, count + 1);\n    try seen.put(t${n}.id, t${n}.count);`).join('\n    ')}
    var it = seen.iterator();
    while (it.next()) |entry| _ = own.grow(entry.value_ptr.*);
    return own;
}
`,
  }),
};
