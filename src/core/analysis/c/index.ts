import type { Language } from '../language';

export const c: Language = {
  id: 'c',
  title: 'C',
  endings: ['c', 'h'],
  settings: /(^|\/)(CMakeLists\.txt|[Mm]akefile|GNUmakefile|[^/]+\.mk)$/,
  made: {
    folders: ['CMakeFiles', '.ccls-cache', '.clangd'],
    path: /(^|\/)(cmake-build-[^/]+|\.deps|\.libs|_deps)\//,
  },
  tests: /(^|\/)(test_[^/]+|[^/]+_tests?|tests?)\.[ch]$/,
  comments: { line: '//', block: ['/*', '*/'] },
};
