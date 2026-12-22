import { Check, Copy as CopyIcon } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { IconButton, keysInWords, toast, toastError } from '../../ui';
import css from './Agents.module.css';

/** A command to run elsewhere, with a button that copies it. */
export function CommandLine({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className={css.command}>
      <code className="selectable">{command}</code>
      <IconButton
        icon={copied ? Check : CopyIcon}
        label={copied ? 'Copied' : 'Copy the command'}
        onClick={() =>
          navigator.clipboard.writeText(command).then(
            () => setCopied(true),
            () =>
              toast(`It couldn't be copied. Select it and press ${keysInWords('Ctrl+C')}.`, {
                tone: 'problem',
              }),
          )
        }
      />
    </div>
  );
}

/** Opens in the person's own browser. */
export function WebLink({ to, children }: { to: string; children: string }) {
  return (
    <a
      href={to}
      onClick={(event) => {
        event.preventDefault();
        api.app.openExternal(to).catch(toastError);
      }}
    >
      {children}
    </a>
  );
}
