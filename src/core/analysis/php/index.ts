import type { Language } from '../language';

export const php: Language = {
  id: 'php',
  title: 'PHP',
  endings: ['php', 'phtml'],
  made: {
    // Composer's packages, what Laravel and Symfony keep for themselves, and WordPress itself around a site.
    path: /(^|\/)vendor\/.+\.(php|phtml)$|(^|\/)(storage\/framework|bootstrap\/cache|var\/cache)\/|^((public|web|public_html|htdocs|wordpress)\/)?wp-(includes|admin)\//,
  },
  tests: /(Test|TestCase|Cest|Spec)\.php$/,
  setup: /(^|\/)(rector|ecs|scoper\.inc|\.php[-_]cs(-fixer)?(\.dist)?)\.php$/,
  joiner: '::',
  comments: { line: '//', block: ['/*', '*/'] },
};
