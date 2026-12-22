import { isMac } from '../../shared/system';
import css from './Keys.module.css';
import { keySigns, keysAloud } from './key-names';

/** `Ctrl+Shift+P` as separate keys. On a Mac as one mark, the way its menus write it: ⇧⌘P. */
export function Keys({ keys }: { keys: string }) {
  const signs = keySigns(keys);
  if (isMac) {
    return (
      <span className={css.keys}>
        <kbd className={css.mac} aria-hidden="true">
          {signs.join('')}
        </kbd>
        <span className="visually-hidden">{keysAloud(keys)}</span>
      </span>
    );
  }
  return (
    <span className={css.keys}>
      {signs.map((key) => (
        <kbd key={key}>{key}</kbd>
      ))}
    </span>
  );
}
