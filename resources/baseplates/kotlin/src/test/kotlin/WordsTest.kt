import kotlin.test.Test
import kotlin.test.assertEquals

class WordsTest {
    @Test
    fun theMostUsedWordComesFirst() {
        val words = countWords("The boat, the tide and the boat")
        assertEquals(listOf(Word("the", 3), Word("boat", 2)), words.take(2))
    }
}
