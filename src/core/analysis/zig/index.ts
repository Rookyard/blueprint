import type { Language } from '../language';

export const zig: Language = {
  id: 'zig',
  title: 'Zig',
  endings: ['zig'],
  settings: /(^|\/)build\.zig(\.zon)?$/,
  made: { folders: ['zig-out', 'zig-cache', '.zig-cache', 'zig-pkg'] },
  tests: /(^|\/)(test|tests|test_[^/]+|[^/]+_tests?)\.zig$/,
  setup: /(^|\/)build\.zig$/,
  comments: { line: '//' },
};
