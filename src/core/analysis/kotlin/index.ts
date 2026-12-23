import type { Language } from '../language';

export const kotlin: Language = {
  id: 'kotlin',
  title: 'Kotlin',
  endings: ['kt', 'kts'],
  made: { folders: ['.gradle', '.kotlin'], path: /(^|\/)build\/(generated|tmp|classes|intermediates)\// },
  tests: /(^|\/)src\/(\w*[tT]est\w*)\/|Tests?\.kt$/,
  setup: /\.gradle\.kts$|(^|\/)buildSrc\//,
  comments: { line: '//', block: ['/*', '*/'] },
};
