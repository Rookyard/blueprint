const std = @import("std");

pub const Word = struct {
    text: []const u8,
    count: usize,
};

fn add(words: []Word, found: usize, text: []const u8) usize {
    for (words[0..found]) |*word| {
        if (std.ascii.eqlIgnoreCase(word.text, text)) {
            word.count += 1;
            return found;
        }
    }
    if (found == words.len) return found;
    words[found] = .{ .text = text, .count = 1 };
    return found + 1;
}

fn moreUsed(_: void, a: Word, b: Word) bool {
    return a.count > b.count;
}

/// Fills `room` with every word in the text, the most used first.
pub fn countWords(text: []const u8, room: []Word) []Word {
    var found: usize = 0;
    var parts = std.mem.tokenizeAny(u8, text, " ,.;:!?\n\t");
    while (parts.next()) |part| {
        found = add(room, found, part);
    }
    std.mem.sort(Word, room[0..found], {}, moreUsed);
    return room[0..found];
}

test "the most used word comes first" {
    var room: [16]Word = undefined;
    const words = countWords("The boat, the tide and the boat", &room);
    try std.testing.expectEqual(@as(usize, 3), words[0].count);
    try std.testing.expectEqualStrings("boat", words[1].text);
}
