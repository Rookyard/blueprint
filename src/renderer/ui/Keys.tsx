import css from './Keys.module.css';

const mac = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac OS');
/** `Ctrl+Shift+P` as separate keys, with Mac names on a Mac. */
export function Keys({ keys }: { keys: string }) {
  const parts = keys.split('+').map((k) => (mac && k === 'Ctrl' ? '⌘' : k));
  return (
    <span className={css.keys}>
      {parts.map((key) => (
        <kbd key={key}>{key}</kbd>
      ))}
    </span>
  );
}
