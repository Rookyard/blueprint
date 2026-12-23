import { type ReactNode, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import { api } from '../../api';
import { Button, Dialog, toastError } from '../../ui';
import css from './Updates.module.css';

/** Words, lists and links. Nothing in the notes can run, load a picture or change how the app looks. */
const ALLOWED = [
  'p',
  'ul',
  'ol',
  'li',
  'strong',
  'em',
  'del',
  'code',
  'pre',
  'blockquote',
  'br',
  'hr',
  'a',
].concat(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const components: Components = {
  a: ({ href, children }) =>
    href && /^https:\/\//i.test(href) ? (
      <a
        href={href}
        title={href}
        onClick={(e) => {
          e.preventDefault();
          api.app.openExternal(href).catch(toastError);
        }}
        onAuxClick={(e) => e.preventDefault()}
      >
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  h1: 'h3',
  h2: 'h3',
  h3: 'h3',
  h4: 'h3',
  h5: 'h3',
  h6: 'h3',
};

export function NewsDialog({
  open,
  version,
  notes,
  onClose,
  children,
}: {
  open: boolean;
  version: string;
  notes: string;
  onClose: () => void;
  /** The next step, when there is one. */
  children?: ReactNode;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`New in ${version}`}
      art="news"
      className={css.news}
      actions={
        <>
          <Button onClick={onClose}>Close</Button>
          {children}
        </>
      }
    >
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: long notes need the keyboard to scroll */}
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for forms */}
      <div className={`${css.notes} selectable`} tabIndex={0} role="group" aria-label="What's new">
        <ReactMarkdown allowedElements={ALLOWED} unwrapDisallowed skipHtml components={components}>
          {notes}
        </ReactMarkdown>
      </div>
    </Dialog>
  );
}

/** A button that opens the notes. */
export function ReadNews({
  version,
  notes,
  onRead,
}: {
  version: string;
  notes: string;
  onRead?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button look="quiet" onClick={() => setOpen(true)}>
        What's new
      </Button>
      <NewsDialog
        open={open}
        version={version}
        notes={notes}
        onClose={() => {
          setOpen(false);
          onRead?.();
        }}
      />
    </>
  );
}
