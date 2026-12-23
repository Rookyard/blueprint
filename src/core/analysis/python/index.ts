import type { Language } from '../language';

export const python: Language = {
  id: 'python',
  title: 'Python',
  endings: ['py', 'pyi', 'pyw'],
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
