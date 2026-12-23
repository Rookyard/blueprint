import unittest

from words import count_words


class CountWords(unittest.TestCase):
    def test_the_most_used_word_comes_first(self):
        counted = count_words("The boat, the tide and the boat")
        self.assertEqual(counted[:2], [("the", 3), ("boat", 2)])


if __name__ == "__main__":
    unittest.main()
