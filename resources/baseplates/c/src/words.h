#ifndef WORDS_H
#define WORDS_H

#define WORD_LENGTH 32

typedef struct {
    char text[WORD_LENGTH];
    int count;
} Word;

/* Fills `words` with every word in the text, the most used first. Returns how many there are. */
int count_words(const char *text, Word *words, int room);

#endif
