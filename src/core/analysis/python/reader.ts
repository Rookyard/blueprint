import { pythonParts } from '../parts';
import type { LanguageReader } from '../readers';
import { files } from '../trees';
import { PythonProject } from './links';
import { readPython } from './read';
import { scanPython } from './scan';

export const reader: LanguageReader = {
  tree: { indented: true, texts: true },
  start: () => files(new PythonProject(), readPython, pythonParts),
  // What a Python function says about itself is inside it.
  scan: (text, path) =>
    scanPython(text, path.endsWith('.pyi')).map((box) => ({ ...box, comment: box.start })),
};
