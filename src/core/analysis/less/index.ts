import type { Language } from '../language';

export const less: Language = {
  id: 'less',
  title: 'Less',
  endings: ['less'],
  comments: { line: '//', block: ['/*', '*/'] },
};
