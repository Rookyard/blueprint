import re
from collections import Counter


def split_words(text: str) -> list[str]:
    return re.findall(r"[\w']+", text.lower())


def count_words(text: str) -> list[tuple[str, int]]:
    """Every word and how often it's there, the most used first."""
    counts = Counter(split_words(text))
    return sorted(counts.items(), key=lambda word: (-word[1], word[0]))
