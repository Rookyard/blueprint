import type { Language } from '../language';
import { goParts } from '../parts';
import { files } from '../trees';
import { GoProject } from './links';
import { readGo } from './read';
import { scanGo } from './scan';

export const go: Language = {
  id: 'go',
  title: 'Go',
  endings: ['go'],
  grammar: () => import('./grammar'),
  tree: { texts: true },
  start: () => {
    const project = new GoProject();
    return files(project, readGo, goParts, (configs) => project.setRoots(configs));
  },
  scan: scanGo,
  settings: /(^|\/)go\.mod$/,
  tests: /_test\.go$/,
  comments: { line: '//', block: ['/*', '*/'] },
};
