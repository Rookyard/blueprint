import Words

func report(_ text: String) {
    for word in countWords(text).prefix(3) {
        print("\(word.text): \(word.count)")
    }
}

let given = CommandLine.arguments.dropFirst().joined(separator: " ")
report(given.isEmpty ? "The boat, the tide and the boat" : given)
