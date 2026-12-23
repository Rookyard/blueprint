using Xunit;

namespace App.Tests;

public class WordsTests
{
    [Fact]
    public void TheMostUsedWordComesFirst()
    {
        var words = Words.Count("The boat, the tide and the boat");
        Assert.Equal(new Word("the", 3), words[0]);
        Assert.Equal(new Word("boat", 2), words[1]);
    }
}
