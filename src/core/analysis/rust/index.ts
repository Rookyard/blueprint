import type { Language } from '../language';

export const rust: Language = {
  id: 'rust',
  title: 'Rust',
  endings: ['rs'],
  settings: /(^|\/)Cargo\.toml$/,
  made: { path: /(^|\/)target\/(debug|release|doc|package|tmp|[\w-]+-[\w-]+-[\w-]+)\// },
  tests: /(^|\/)tests?\.rs$|_tests?\.rs$/,
  setup: /(^|\/)build\.rs$/,
  joiner: '::',
  comments: { line: '//', block: ['/*', '*/'] },
};
