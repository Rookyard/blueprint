const std = @import("std");
const words = @import("words.zig");

fn report(text: []const u8) void {
    var room: [256]words.Word = undefined;
    const counted = words.countWords(text, &room);
    for (counted[0..@min(3, counted.len)]) |word| {
        std.debug.print("{s}: {d}\n", .{ word.text, word.count });
    }
}

pub fn main() void {
    report("The boat, the tide and the boat");
}
