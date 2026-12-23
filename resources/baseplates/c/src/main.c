#include <stdio.h>
#include <string.h>

#include "words.h"

#define ROOM 256

static void report(const char *text) {
    Word words[ROOM];
    int found = count_words(text, words, ROOM);
    for (int i = 0; i < found && i < 3; i++) printf("%-12s %d\n", words[i].text, words[i].count);
}

int main(int argc, char **argv) {
    char text[4096] = "";
    for (int i = 1; i < argc; i++) {
        if (strlen(text) + strlen(argv[i]) + 2 > sizeof text) break;
        strcat(text, argv[i]);
        strcat(text, " ");
    }
    report(argc > 1 ? text : "The boat, the tide and the boat");
    return 0;
}
