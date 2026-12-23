import type { Language } from '../language';

export const swift: Language = {
  id: 'swift',
  title: 'Swift',
  endings: ['swift'],
  made: { folders: ['.build', '.swiftpm', 'DerivedData', 'Pods', 'Carthage'] },
  tests: /[a-z]Tests?\.swift$/,
  setup: /(^|\/)Package(@swift-[\d.]+)?\.swift$/,
  comments: { line: '//', block: ['/*', '*/'] },
};
