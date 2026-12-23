#include <stdio.h>
#include <string.h>

#include "words.h"

int main(void) {
    Word words[16];
    int found = count_words("The boat, the tide and the boat", words, 16);
    int right = found == 4 && strcmp(words[0].text, "the") == 0 && words[0].count == 3 &&
                strcmp(words[1].text, "boat") == 0 && words[1].count == 2;
    puts(right ? "The most used word comes first" : "The words are in the wrong order");
    return right ? 0 : 1;
}
