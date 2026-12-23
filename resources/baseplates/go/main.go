package main

import (
	"fmt"
	"os"
	"strings"
)

func report(text string) string {
	var lines []string
	for i, word := range countWords(text) {
		if i == 3 {
			break
		}
		lines = append(lines, fmt.Sprintf("%-12s %d", word.Text, word.Count))
	}
	return strings.Join(lines, "\n")
}

func main() {
	text := strings.Join(os.Args[1:], " ")
	if text == "" {
		text = "The boat, the tide and the boat"
	}
	fmt.Println(report(text))
}
