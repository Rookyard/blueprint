import type { Language } from '../language';

export const scala: Language = {
  id: 'scala',
  title: 'Scala',
  endings: ['scala', 'sc'],
  made: {
    folders: ['.bloop', '.metals', '.scala-build'],
    path: /(^|\/)target\/(scala-[\d.]+|streams|classes)\//,
  },
  tests: /(^|\/)src\/(test|it)\/|(Spec|Suite|Tests?)\.scala$/,
  setup: /(^|\/)project\/[^/]+\.scala$/,
  comments: { line: '//', block: ['/*', '*/'] },
};
