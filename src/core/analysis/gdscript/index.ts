import type { Language } from '../language';

export const gdscript: Language = {
  id: 'gdscript',
  title: 'GDScript',
  endings: ['gd'],
  settings: /(^|\/)project\.godot$|\.tscn$/,
  made: { folders: ['.godot', '.import'], path: /(^|\/)addons\/(gut|gdUnit4)\// },
  tests: /(^|\/)test_[^/]+\.gd$|_test\.gd$/,
  comments: { line: '#' },
};
