#pragma once

#include <string>
#include <vector>

struct Word {
    std::string text;
    int count;
};

/// Every word and how often it's there, the most used first.
std::vector<Word> countWords(const std::string& text);
