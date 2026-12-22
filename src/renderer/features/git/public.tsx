/** What other features may use from git. */
import { GitBranch as Glyph } from '@phosphor-icons/react';
import { useGit } from '../../state/git';
import { Tooltip } from '../../ui';
import { useKeysOf } from '../../workspace/keys';
import css from './BranchButton.module.css';
import { openSwitcher } from './BranchSwitcher';
import { shortId } from './words';

export { showCommit } from './store';

/** The branch you're on, for the title bar. It opens the quick way to another one. */
export function BranchButton() {
  const git = useGit((s) => s.git);
  const keys = useKeysOf('git.switch');
  if (git.kind !== 'ready') return null;
  const { branch, head, ahead, behind } = git;
  const name = branch ?? (head ? shortId(head) : 'nothing yet');
  const apart = [behind > 0 && `${behind} to get`, ahead > 0 && `${ahead} to send`]
    .filter(Boolean)
    .join(', ');
  return (
    <Tooltip
      text={`${branch ? `On ${branch}` : 'On one commit, not on a branch'}${apart && `. ${apart}`}`}
      keys={keys}
    >
      <button
        type="button"
        className={css.branch}
        aria-haspopup="dialog"
        aria-label={`Branch ${name}${apart && `, ${apart}`}. Switch to another`}
        onClick={openSwitcher}
      >
        <Glyph size={14} aria-hidden="true" />
        <span>{name}</span>
        {ahead + behind > 0 && <i className={css.apart} aria-hidden="true" />}
      </button>
    </Tooltip>
  );
}
