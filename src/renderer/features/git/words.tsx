/** The words of this screen: plain ones first, and git's own beside them for whoever looks for those. */
import type { GitFile, GitMark } from '../../../shared';
import css from './Git.module.css';

/** Git's own word for something, in small print. */
export function GitWord({ children }: { children: string }) {
  return <small className={css.word}>{children}</small>;
}

export const many = (n: number, one: string, more = `${one}s`) =>
  `${n.toLocaleString()} ${n === 1 ? one : more}`;

export const MARK_WORDS: Record<GitMark | 'new', string> = {
  added: 'new',
  new: 'new',
  changed: '',
  removed: 'gone',
  moved: 'moved',
  'kind-changed': 'other kind',
};
export const MARK_SIGNS: Record<GitMark | 'new', string> = {
  added: '+',
  new: '+',
  changed: '~',
  removed: '−',
  moved: '→',
  'kind-changed': '~',
};
/** Which of the three colors a mark has. */
export const toneOf = (mark: GitMark | 'new' | null): 'added' | 'changed' | 'removed' =>
  mark === 'added' || mark === 'new' ? 'added' : mark === 'removed' ? 'removed' : 'changed';

export const CLASH_WORDS: Record<NonNullable<GitFile['clash']>, string> = {
  'both-changed': 'Both sides changed it',
  'both-added': 'Both sides made it',
  'we-removed': 'You removed it, they changed it',
  'they-removed': 'They removed it, you changed it',
  'both-removed': 'Both sides removed it',
};
export const MIDDLE_WORDS = {
  merge: 'Merging',
  rebase: 'Moving commits',
  'cherry-pick': 'Copying a commit',
  revert: 'Taking a commit out',
} as const;

export const shortId = (id: string) => id.slice(0, 7);
