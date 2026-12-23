public final class Main {
    private static void report(String text) {
        Words.count(text).stream()
            .limit(3)
            .forEach(word -> System.out.printf("%-12s %d%n", word.text(), word.count()));
    }

    public static void main(String[] args) {
        report(args.length > 0 ? String.join(" ", args) : "The boat, the tide and the boat");
    }
}
