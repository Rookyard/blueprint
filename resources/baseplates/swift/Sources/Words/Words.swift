public struct Word: Equatable {
    public let text: String
    public let count: Int

    public init(text: String, count: Int) {
        self.text = text
        self.count = count
    }
}

func splitWords(_ text: String) -> [String] {
    text.lowercased()
        .split { !$0.isLetter && !$0.isNumber && $0 != "'" }
        .map(String.init)
}

/// Every word and how often it's there, the most used first.
public func countWords(_ text: String) -> [Word] {
    var counts: [String: Int] = [:]
    for word in splitWords(text) {
        counts[word, default: 0] += 1
    }
    return counts
        .map { Word(text: $0.key, count: $0.value) }
        .sorted { $0.count == $1.count ? $0.text < $1.text : $0.count > $1.count }
}
