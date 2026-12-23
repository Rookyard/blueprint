import { goParts } from '../parts';
import type { LanguageReader } from '../readers';
import { files } from '../trees';
import { GoProject } from './links';
import { readGo } from './read';
import { scanGo } from './scan';

export const reader: LanguageReader = {
  tree: { texts: true },
  start: () => {
    const project = new GoProject();
    return files(project, readGo, goParts, (configs) => project.setRoots(configs));
  },
  scan: scanGo,
};
