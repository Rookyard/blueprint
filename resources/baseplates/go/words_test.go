package main

import "testing"

func TestTheMostUsedWordComesFirst(t *testing.T) {
	words := countWords("The boat, the tide and the boat")
	if words[0] != (Word{"the", 3}) || words[1] != (Word{"boat", 2}) {
		t.Errorf("got %v", words)
	}
}
