import 'package:__snake__/words.dart';
import 'package:test/test.dart';

void main() {
  test('the most used word comes first', () {
    final words = countWords('The boat, the tide and the boat');
    expect([words[0].text, words[0].count], ['the', 3]);
    expect([words[1].text, words[1].count], ['boat', 2]);
  });
}
