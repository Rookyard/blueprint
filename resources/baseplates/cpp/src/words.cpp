#include "words.hpp"

#include <algorithm>
#include <cctype>
#include <map>

static std::vector<std::string> splitWords(const std::string& text) {
    std::vector<std::string> words;
    std::string word;
    for (unsigned char letter : text + " ") {
        if (std::isalnum(letter)) {
            word += static_cast<char>(std::tolower(letter));
        } else if (!word.empty()) {
            words.push_back(word);
            word.clear();
        }
    }
    return words;
}

std::vector<Word> countWords(const std::string& text) {
    std::map<std::string, int> counts;
    for (const auto& word : splitWords(text)) counts[word]++;

    std::vector<Word> words;
    for (const auto& [text, count] : counts) words.push_back({text, count});
    // The map is in alphabetical order already, and a stable sort keeps that for equal counts.
    std::stable_sort(words.begin(), words.end(),
                     [](const Word& a, const Word& b) { return a.count > b.count; });
    return words;
}
