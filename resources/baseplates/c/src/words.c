#include "words.h"

#include <ctype.h>
#include <stdlib.h>
#include <string.h>

/* Copies the next word in lower case and returns where to go on. NULL at the end. */
static const char *next_word(const char *text, char *word) {
    int length = 0;
    while (*text && !isalnum((unsigned char)*text)) text++;
    if (!*text) return NULL;
    while (isalnum((unsigned char)*text)) {
        if (length < WORD_LENGTH - 1) word[length++] = (char)tolower((unsigned char)*text);
        text++;
    }
    word[length] = '\0';
    return text;
}

static int by_count(const void *left, const void *right) {
    const Word *a = left;
    const Word *b = right;
    if (a->count != b->count) return b->count - a->count;
    return strcmp(a->text, b->text);
}

static int add_word(Word *words, int found, int room, const char *text) {
    for (int i = 0; i < found; i++) {
        if (strcmp(words[i].text, text) == 0) {
            words[i].count++;
            return found;
        }
    }
    if (found == room) return found;
    strcpy(words[found].text, text);
    words[found].count = 1;
    return found + 1;
}

int count_words(const char *text, Word *words, int room) {
    char word[WORD_LENGTH];
    int found = 0;
    while ((text = next_word(text, word)) != NULL) found = add_word(words, found, room, word);
    qsort(words, (size_t)found, sizeof(Word), by_count);
    return found;
}
