import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

public final class Words {
    public record Word(String text, int count) {}

    private Words() {}

    private static List<String> split(String text) {
        return Arrays.stream(text.toLowerCase().split("[^\\p{L}\\p{N}']+"))
            .filter(word -> !word.isEmpty())
            .toList();
    }

    /** Every word and how often it's there, the most used first. */
    public static List<Word> count(String text) {
        Map<String, Integer> counts = new TreeMap<>();
        for (String word : split(text)) counts.merge(word, 1, Integer::sum);
        return counts.entrySet().stream()
            .map(entry -> new Word(entry.getKey(), entry.getValue()))
            .sorted(Comparator.comparingInt(Word::count).reversed())
            .toList();
    }
}
