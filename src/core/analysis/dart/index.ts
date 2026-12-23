import type { Language } from '../language';

export const dart: Language = {
  id: 'dart',
  title: 'Dart',
  endings: ['dart'],
  settings: /(^|\/)pubspec\.yaml$/,
  made: {
    folders: ['.dart_tool', '.pub-cache', '.symlinks'],
    path: /\.(g|gr|freezed|mocks|config|chopper|pb|pbenum|pbjson|pbgrpc|swagger)\.dart$|(^|\/)generated_plugin_registrant\.dart$/,
  },
  tests: /_test\.dart$/,
  setup: /(^|\/)firebase_options\.dart$/,
  comments: { line: '//', block: ['/*', '*/'] },
};
