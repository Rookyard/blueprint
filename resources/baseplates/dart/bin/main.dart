import 'package:__snake__/words.dart';

void report(String text) {
  for (final word in countWords(text).take(3)) {
    print('${word.text.padRight(12)} ${word.count}');
  }
}

void main(List<String> arguments) {
  report(arguments.isEmpty ? 'The boat, the tide and the boat' : arguments.join(' '));
}
