import sys

from words import count_words


def report(text: str) -> str:
    return "\n".join(f"{word:<12} {count}" for word, count in count_words(text)[:3])


def main() -> None:
    print(report(" ".join(sys.argv[1:]) or "The boat, the tide and the boat"))


if __name__ == "__main__":
    main()
