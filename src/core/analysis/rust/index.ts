import { startCommon } from '../common';
import type { Language } from '../language';
import { spec } from './spec';

export const rust: Language = {
  id: 'rust',
  title: 'Rust',
  endings: ['rs'],
  grammar: () => import('./grammar'),
  tree: {
    texts: true,
    // The grammar takes `&raw` for the start of `&raw const x`, although it's a name most of the time.
    ready: (text) => text.replace(/&raw(?!\s+(?:const|mut)\b)\b/g, '&row'),
  },
  start: startCommon(spec),
  settings: /(^|\/)Cargo\.toml$/,
  made: { path: /(^|\/)target\/(debug|release|doc|package|tmp|[\w-]+-[\w-]+-[\w-]+)\// },
  tests: /(^|\/)tests?\.rs$|_tests?\.rs$/,
  setup: /(^|\/)build\.rs$/,
  joiner: spec.joiner,
  comments: { line: '//', block: ['/*', '*/'] },
};
