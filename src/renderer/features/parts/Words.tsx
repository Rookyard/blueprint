import { cx } from '../../ui';
import css from './Parts.module.css';
import type { wordsFor } from './slicing';

/** The words on a piece: a sentence, a name from the code, or both. */
export function Words({ name, label, nameFirst }: ReturnType<typeof wordsFor>) {
  const said = label && <span className={nameFirst ? css.quietLabel : css.label}>{label}</span>;
  const named = name && <span className={cx('code', nameFirst ? css.label : css.ownName)}>{name}</span>;
  return nameFirst ? (
    <>
      {named}
      {said}
    </>
  ) : (
    <>
      {said}
      {named}
    </>
  );
}
