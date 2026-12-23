import type { Language } from '../language';

export const html: Language = {
  id: 'html',
  title: 'HTML',
  endings: ['html', 'htm'],
  // Reports that test tools leave behind.
  made: { path: /(^|\/)(playwright-report|storybook-static|htmlcov|_site)\// },
  comments: { block: ['<!--', '-->'] },
};
