#include <iomanip>
#include <iostream>
#include <string>

#include "words.hpp"

static void report(const std::string& text) {
    int shown = 0;
    for (const auto& word : countWords(text)) {
        if (shown++ == 3) break;
        std::cout << std::left << std::setw(12) << word.text << ' ' << word.count << '\n';
    }
}

int main(int argc, char** argv) {
    std::string text;
    for (int i = 1; i < argc; i++) text += std::string(argv[i]) + " ";
    report(text.empty() ? "The boat, the tide and the boat" : text);
}
