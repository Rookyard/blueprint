import { Fragment } from 'react';

/** A sentence from somebody's code, like "Calls `done` once.", with the words between ticks as code. */
export function Plain({ text }: { text: string }) {
  const pieces = text.split(/`([^`\n]+)`/);
  if (pieces.length === 1) return text;
  return pieces.map((piece, i) =>
    // The pieces never move, and every second one was between ticks.
    // biome-ignore lint/suspicious/noArrayIndexKey: see above
    i % 2 === 1 ? <code key={i}>{piece}</code> : <Fragment key={i}>{piece}</Fragment>,
  );
}
