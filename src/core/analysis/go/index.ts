import type { Language } from '../language';

export const go: Language = {
  id: 'go',
  title: 'Go',
  endings: ['go'],
  settings: /(^|\/)go\.mod$/,
  tests: /_test\.go$/,
  comments: { line: '//', block: ['/*', '*/'] },
};
