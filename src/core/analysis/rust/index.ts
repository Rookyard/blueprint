import type { Language } from '../language';

export const rust: Language = {
  id: 'rust',
  title: 'Rust',
  endings: ['rs'],
  settings: /(^|\/)Cargo\.toml$/,
  made: { path: /(^|\/)target\/(debug|release|doc|package|tmp|\w+(-\w*){2,})\// },
  tests: /(^|\/)tests?\.rs$|_tests?\.rs$/,
  setup: /(^|\/)build\.rs$/,
  joiner: '::',
  comments: { line: '//', block: ['/*', '*/'] },
};
