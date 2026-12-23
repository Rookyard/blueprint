namespace App;

public static class Program
{
    private static void Report(string text)
    {
        foreach (var word in Words.Count(text).Take(3))
        {
            Console.WriteLine($"{word.Text,-12} {word.Count}");
        }
    }

    public static void Main(string[] args)
    {
        Report(args.Length > 0 ? string.Join(' ', args) : "The boat, the tide and the boat");
    }
}
