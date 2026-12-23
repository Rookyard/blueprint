import type { Language } from '../language';

export const shell: Language = {
  id: 'shell',
  title: 'Shell',
  endings: ['sh', 'bash', 'zsh', 'ksh'],
  names: [
    '.bashrc',
    '.bash_profile',
    '.bash_aliases',
    '.profile',
    '.zshrc',
    '.zshenv',
    '.zprofile',
    '.envrc',
  ],
  tests: /[._-]tests?\.(sh|bash|zsh)$/,
  comments: { line: '#' },
};
