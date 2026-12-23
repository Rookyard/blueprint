import type { Language } from '../language';

export const objc: Language = {
  id: 'objc',
  title: 'Objective-C',
  endings: ['m', 'mm'],
  // A header with one of these in it is nobody else's.
  takes: { endings: ['h'], when: /^[ \t]*(@(interface|protocol|class|import)\b|#[ \t]*import\b)/m },
  tests: /(^|\/)[^/]*Tests?\.mm?$/,
  comments: { line: '//', block: ['/*', '*/'] },
};
