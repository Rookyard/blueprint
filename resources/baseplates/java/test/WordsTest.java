import java.util.List;

public final class WordsTest {
    private static void check(boolean right, String what) {
        if (!right) throw new AssertionError(what);
        System.out.println("Fine: " + what);
    }

    public static void main(String[] args) {
        List<Words.Word> words = Words.count("The boat, the tide and the boat");
        check(words.get(0).equals(new Words.Word("the", 3)), "the most used word comes first");
        check(words.get(1).equals(new Words.Word("boat", 2)), "the next one comes second");
    }
}
