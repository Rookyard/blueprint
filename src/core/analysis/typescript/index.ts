/** TypeScript and JavaScript are read by the compiler itself, see `project.ts`. */
import type { Language } from '../language';

const comments: Language['comments'] = { line: '//', block: ['/*', '*/'] };

export const typescript: Language = {
  id: 'typescript',
  title: 'TypeScript',
  // Vue and Svelte files hold a script, which is what is read of them.
  endings: ['ts', 'tsx', 'mts', 'cts', 'vue', 'svelte'],
  comments,
};
export const javascript: Language = {
  id: 'javascript',
  title: 'JavaScript',
  endings: ['js', 'jsx', 'mjs', 'cjs'],
  comments,
};
