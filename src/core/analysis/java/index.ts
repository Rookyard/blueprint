import type { Language } from '../language';
import { javaParts } from '../parts';
import { files } from '../trees';
import { JavaProject } from './links';
import { readJava } from './read';
import { scanJava } from './scan';

export const java: Language = {
  id: 'java',
  title: 'Java',
  endings: ['java'],
  grammar: () => import('./grammar'),
  tree: { texts: true },
  start: () => files(new JavaProject(), readJava, javaParts),
  scan: scanJava,
  comments: { line: '//', block: ['/*', '*/'] },
};
