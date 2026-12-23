import { startCommon } from '../common';
import type { Language } from '../language';
import { isHalfWritten, withoutBoth, withoutCpp, withoutElse, withoutNotes } from './ready';
import { cSpec } from './spec';

export const c: Language = {
  id: 'c',
  title: 'C',
  endings: ['c', 'h'],
  grammar: () => import('./grammar'),
  tree: {
    texts: true,
    ready: withoutCpp,
    repairs: [withoutNotes, withoutElse, withoutBoth].map((repair) => (text) => repair(withoutCpp(text))),
    isBroken: isHalfWritten,
  },
  start: startCommon(cSpec, 'c'),
  settings: /(^|\/)(CMakeLists\.txt|[Mm]akefile|GNUmakefile|[^/]+\.mk)$/,
  made: {
    folders: ['CMakeFiles', '.ccls-cache', '.clangd'],
    path: /(^|\/)(cmake-build-[^/]+|\.deps|\.libs|_deps)\//,
  },
  tests: /(^|\/)(test_[^/]+|[^/]+_tests?|tests?)\.[ch]$/,
  comments: { line: '//', block: ['/*', '*/'] },
};
