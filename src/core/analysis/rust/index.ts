import { startCommon } from '../common';
import type { Language } from '../language';
import { spec } from './spec';

export const rust: Language = {
  id: 'rust',
  title: 'Rust',
  endings: ['rs'],
  grammar: () => import('./grammar'),
  tree: { texts: true },
  start: startCommon(spec),
  settings: /(^|\/)Cargo\.toml$/,
  made: { path: /(^|\/)target\/(debug|release|doc|package|tmp|[\w-]+-[\w-]+-[\w-]+)\// },
  tests: /(^|\/)tests?\.rs$|_tests?\.rs$/,
  setup: /(^|\/)build\.rs$/,
  comments: { line: '//', block: ['/*', '*/'] },
};
