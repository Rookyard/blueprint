package main

import (
	"sort"
	"strings"
	"unicode"
)

// Word is one word and how often it's there.
type Word struct {
	Text  string
	Count int
}

func splitWords(text string) []string {
	return strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsNumber(r) && r != '\''
	})
}

// countWords gives every word, the most used first.
func countWords(text string) []Word {
	counts := map[string]int{}
	for _, word := range splitWords(text) {
		counts[word]++
	}
	words := make([]Word, 0, len(counts))
	for text, count := range counts {
		words = append(words, Word{text, count})
	}
	sort.Slice(words, func(i, j int) bool {
		if words[i].Count != words[j].Count {
			return words[i].Count > words[j].Count
		}
		return words[i].Text < words[j].Text
	})
	return words
}
