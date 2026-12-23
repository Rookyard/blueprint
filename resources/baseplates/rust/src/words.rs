use std::collections::HashMap;

pub struct Word {
    pub text: String,
    pub count: usize,
}

fn split_words(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric() && c != '\'')
        .filter(|word| !word.is_empty())
        .map(str::to_lowercase)
        .collect()
}

/// Every word and how often it's there, the most used first.
pub fn count_words(text: &str) -> Vec<Word> {
    let mut counts: HashMap<String, usize> = HashMap::new();
    for word in split_words(text) {
        *counts.entry(word).or_insert(0) += 1;
    }
    let mut words: Vec<Word> = counts
        .into_iter()
        .map(|(text, count)| Word { text, count })
        .collect();
    words.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.text.cmp(&b.text)));
    words
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_most_used_word_comes_first() {
        let words = count_words("The boat, the tide and the boat");
        assert_eq!((words[0].text.as_str(), words[0].count), ("the", 3));
        assert_eq!((words[1].text.as_str(), words[1].count), ("boat", 2));
    }
}
