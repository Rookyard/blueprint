using System.Text.RegularExpressions;

namespace App;

public record Word(string Text, int Count);

public static class Words
{
    private static IEnumerable<string> Split(string text) =>
        Regex.Matches(text.ToLowerInvariant(), @"[\w']+").Select(match => match.Value);

    /// <summary>Every word and how often it's there, the most used first.</summary>
    public static List<Word> Count(string text) =>
        Split(text)
            .GroupBy(word => word)
            .Select(same => new Word(same.Key, same.Count()))
            .OrderByDescending(word => word.Count)
            .ThenBy(word => word.Text, StringComparer.Ordinal)
            .ToList();
}
