import type { Language } from '../language';
import { pythonParts } from '../parts';
import { files } from '../trees';
import { PythonProject } from './links';
import { readPython } from './read';
import { scanPython } from './scan';

export const python: Language = {
  id: 'python',
  title: 'Python',
  endings: ['py', 'pyi', 'pyw'],
  grammar: () => import('./grammar'),
  tree: { indented: true, texts: true },
  start: () => files(new PythonProject(), readPython, pythonParts),
  // What a Python function says about itself is inside it.
  scan: (text, path) =>
    scanPython(text, path.endsWith('.pyi')).map((box) => ({ ...box, comment: box.start })),
  made: {
    folders: [
      '__pycache__',
      '.venv',
      'venv',
      '.tox',
      '.mypy_cache',
      '.pytest_cache',
      'site-packages',
      '.eggs',
    ],
  },
  tests: /(^|\/)test_[^/]+\.py$|_test\.py$|(^|\/)conftest\.py$/,
  setup: /(^|\/)docs?\/(source\/)?conf\.py$/i,
  comments: { line: '#' },
};
