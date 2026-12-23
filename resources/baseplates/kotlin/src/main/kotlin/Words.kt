data class Word(val text: String, val count: Int)

private fun splitWords(text: String): List<String> =
    Regex("[\\p{L}\\p{N}']+").findAll(text.lowercase()).map { it.value }.toList()

/** Every word and how often it's there, the most used first. */
fun countWords(text: String): List<Word> =
    splitWords(text)
        .groupingBy { it }
        .eachCount()
        .map { (text, count) -> Word(text, count) }
        .sortedWith(compareByDescending<Word> { it.count }.thenBy { it.text })
