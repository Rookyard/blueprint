import { Plus, X } from '@phosphor-icons/react';
import { useState } from 'react';
import { IconButton, TextField } from '../../ui';
import css from './Settings.module.css';

/** A short list of names that can grow and shrink. */
export function NameList({
  label,
  names,
  onChange,
}: {
  label: string;
  names: string[];
  onChange: (names: string[]) => void;
}) {
  const [text, setText] = useState('');
  const name = text.trim();
  const problem = /[\\/]/.test(name)
    ? 'Just the name, without a path.'
    : names.includes(name)
      ? "That one's in the list already."
      : undefined;
  return (
    <div className={css.names}>
      <ul>
        {names.map((n) => (
          <li key={n}>
            <code>{n}</code>
            <IconButton
              icon={X}
              size="s"
              label={`Show ${n} again`}
              onClick={() => onChange(names.filter((other) => other !== n))}
            />
          </li>
        ))}
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name || problem) return;
          onChange([...names, name]);
          setText('');
        }}
      >
        <TextField
          label={label}
          quietLabel
          code
          placeholder="dist"
          value={text}
          problem={problem}
          onChange={(e) => setText(e.target.value)}
        />
        <IconButton icon={Plus} label="Add to the list" type="submit" disabled={!name || Boolean(problem)} />
      </form>
    </div>
  );
}
