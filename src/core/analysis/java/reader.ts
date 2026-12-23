import { javaParts } from '../parts';
import type { LanguageReader } from '../readers';
import { files } from '../trees';
import { JavaProject } from './links';
import { readJava } from './read';
import { scanJava } from './scan';

export const reader: LanguageReader = {
  tree: { texts: true },
  start: () => files(new JavaProject(), readJava, javaParts),
  scan: scanJava,
};
