mod words;

use words::count_words;

fn report(text: &str) -> String {
    count_words(text)
        .iter()
        .take(3)
        .map(|word| format!("{:<12} {}", word.text, word.count))
        .collect::<Vec<_>>()
        .join("\n")
}

fn main() {
    let given: Vec<String> = std::env::args().skip(1).collect();
    let text = if given.is_empty() {
        "The boat, the tide and the boat".to_string()
    } else {
        given.join(" ")
    };
    println!("{}", report(&text));
}
