#!/usr/bin/env bash

split_words() {
  tr '[:upper:]' '[:lower:]' | tr -cs "[:alnum:]'" '\n' | sed '/^$/d'
}

# Reads a text and gives every word and how often it's there, the most used first.
count_words() {
  split_words | sort | uniq -c | sort -k1,1nr -k2,2 | awk '{ print $2, $1 }'
}
