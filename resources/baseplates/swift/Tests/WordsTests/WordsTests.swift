import XCTest

@testable import Words

final class WordsTests: XCTestCase {
    func testTheMostUsedWordComesFirst() {
        let words = countWords("The boat, the tide and the boat")
        XCTAssertEqual(words[0], Word(text: "the", count: 3))
        XCTAssertEqual(words[1], Word(text: "boat", count: 2))
    }
}
