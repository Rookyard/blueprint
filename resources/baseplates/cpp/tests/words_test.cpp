#include <iostream>

#include "words.hpp"

int main() {
    const auto words = countWords("The boat, the tide and the boat");
    const bool right = words.size() == 4 && words[0].text == "the" && words[0].count == 3 &&
                       words[1].text == "boat" && words[1].count == 2;
    std::cout << (right ? "The most used word comes first\n" : "The words are in the wrong order\n");
    return right ? 0 : 1;
}
