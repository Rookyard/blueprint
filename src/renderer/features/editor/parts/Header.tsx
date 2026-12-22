import { ArrowDown, ArrowUp, BookOpenText, ImageSquare, PencilSimple } from '@phosphor-icons/react';
import { DropdownMenu } from 'radix-ui';
import type { CSSProperties } from 'react';
import { useStore } from 'zustand';
import { extensionOf } from '../../../../shared';
import { IconButton, Tooltip } from '../../../ui';
import { useKeysOf } from '../../../workspace/keys';
import { saveFile, useBufferInfo } from '../buffers';
import { reveal } from '../view/jump';
import type { Session } from '../view/session';
import { Crumbs } from './Crumbs';
import css from './Editor.module.css';
import { signOf } from './HoverCard';

export function Header({ session }: { session: Session }) {
  const inside = useStore(session.ui, (s) => s.inside);
  const elsewhere = useStore(session.ui, (s) => s.elsewhere);
  const reading = useStore(session.ui, (s) => s.reading);
  const info = useBufferInfo(session.path);
  const extension = extensionOf(session.path);
  const isPicture = extension === 'svg';
  const isPage = isPicture || ['md', 'markdown', 'mdx'].includes(extension);
  const ready = info.status === 'ready';
  const saveKeys = useKeysOf('editor.save');
  return (
    <header className={css.header}>
      <Crumbs session={session} inside={inside} />
      {info.dirty && (
        <Tooltip text="Not saved yet. Save it" keys={saveKeys}>
          <button
            type="button"
            className={css.unsaved}
            aria-label="Not saved yet. Save it"
            onClick={() => void saveFile(session.path)}
          />
        </Tooltip>
      )}
      {elsewhere && session.view && (
        <button
          type="button"
          className={css.chip}
          aria-label={`${elsewhere.name} changed line ${elsewhere.line}. Go there`}
          onClick={() => {
            const { view } = session;
            const place = { line: elsewhere.line, column: 0 };
            if (view) reveal(view, { start: place, end: place }, false);
            session.set({ elsewhere: null });
          }}
        >
          <i className={css.who} style={{ '--who': elsewhere.color } as CSSProperties} aria-hidden="true" />
          <span>
            <span className={css.long}>{elsewhere.name} changed </span>line {elsewhere.line}
          </span>
          {isAbove(session, elsewhere.line) ? (
            <ArrowUp size={13} aria-hidden="true" />
          ) : (
            <ArrowDown size={13} aria-hidden="true" />
          )}
        </button>
      )}
      <Problems session={session} />
      {ready && !reading && <Where session={session} />}
      {isPage && ready && (
        <IconButton
          icon={reading ? PencilSimple : isPicture ? ImageSquare : BookOpenText}
          label={reading ? 'Edit the text' : isPicture ? 'See the picture' : 'Read it as a page'}
          onClick={() => session.set({ reading: !reading })}
        />
      )}
    </header>
  );
}
function Where({ session }: { session: Session }) {
  const keys = useKeysOf('editor.goToLine');
  const cursor = useStore(session.ui, (s) => s.cursor);
  return (
    <Tooltip text="Go to a line" keys={keys}>
      <button type="button" className={`${css.chip} ${css.where}`} onClick={() => session.openBar('line')}>
        {cursor.carets > 1
          ? `${cursor.carets} cursors`
          : cursor.selected > 0
            ? `${cursor.selected.toLocaleString()} selected`
            : `${cursor.line}:${cursor.column + 1}`}
      </button>
    </Tooltip>
  );
}
function isAbove(session: Session, line: number): boolean {
  const { view } = session;
  if (!view) return false;
  return view.state.doc.lineAt(view.viewport.from).number > line;
}

function Problems({ session }: { session: Session }) {
  const problems = useStore(session.ui, (s) => s.problems);
  const serious = problems.filter((p) => p.severity !== 'hint');
  const [worst] = [...serious].sort((a, b) => a.severity.localeCompare(b.severity));
  if (!worst) return null;
  const Sign = signOf(worst);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        className={css.chip}
        data-tone={worst.severity}
        aria-label={`${serious.length} problem${serious.length === 1 ? '' : 's'} in this file`}
      >
        <Sign size={14} aria-hidden="true" />
        {serious.length}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className={css.list}
          style={{ width: 420 }}
          align="end"
          sideOffset={5}
          collisionPadding={8}
        >
          {serious.map((problem) => {
            const Mark = signOf(problem);
            return (
              <DropdownMenu.Item
                key={`${problem.range.start.line}:${problem.range.start.column}${problem.message}`}
                className={css.listItem}
                onSelect={() => {
                  const { view } = session;
                  if (view) setTimeout(() => reveal(view, problem.range, true));
                }}
              >
                <Mark size={15} aria-hidden="true" style={{ color: `var(--${toneOf[problem.severity]})` }} />
                <span>{problem.message}</span>
                <small>{problem.range.start.line}</small>
              </DropdownMenu.Item>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
const toneOf = { error: 'removed', warning: 'changed', hint: 'ink-3' } as const;
