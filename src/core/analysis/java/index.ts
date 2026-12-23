import type { Language } from '../language';

export const java: Language = {
  id: 'java',
  title: 'Java',
  endings: ['java'],
  comments: { line: '//', block: ['/*', '*/'] },
};
