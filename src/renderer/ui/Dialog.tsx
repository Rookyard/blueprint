import { Dialog as Base } from 'radix-ui';
import { type CSSProperties, type ReactNode, useRef } from 'react';
import { create } from 'zustand';
import { Button } from './Button';
import { cx } from './cx';
import { rememberFocus } from './focus-back';
import { type From, openedFrom } from './opened-from';
import { Picture } from './Picture';
import type { PictureName } from './pictures';
import { Shade } from './Shade';
import css from './Surface.module.css';
import { Wire } from './Wire';

/** The head of a dialog has the color of a kind of box. Which one goes with what it's about. */
const HEADS: Partial<Record<PictureName, string>> = {
  careful: '--box-component',
  clash: '--box-component',
  note: '--box-value',
  sun: '--box-value',
  news: '--box-value',
  town: '--box-component',
  project: '--box-component',
  git: '--box-hook',
  keys: '--box-hook',
  agent: '--box-class',
  allow: '--box-class',
  run: '--box-class',
};
const headOf = (art: PictureName) => `var(${HEADS[art] ?? '--box-function'})`;

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** The small picture on its head. It also picks the color. */
  art?: PictureName;
  /** One or two sentences. Read aloud when the dialog opens. */
  text?: ReactNode;
  children?: ReactNode;
  /** Stay in reach at the bottom while the rest scrolls. */
  actions?: ReactNode;
  /** A button in the corner of the head, for a dialog without actions. Last in the order of the keyboard. */
  corner?: ReactNode;
  className?: string;
}
export function Dialog(props: DialogProps) {
  const { open, onClose, title, art = 'ask', text, children, actions, corner, className } = props;
  // Read while drawing, before a field in the dialog can take the keyboard for itself.
  const back = useRef<(() => void) | null>(null);
  const from = useRef<From | null>(null);
  const box = useRef<HTMLDivElement>(null);
  if (open && !back.current) {
    back.current = rememberFocus();
    from.current = openedFrom();
  }
  return (
    <Base.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Base.Portal>
        <Base.Overlay asChild>
          <Shade />
        </Base.Overlay>
        <Base.Content
          ref={box}
          className={cx(css.dialog, className)}
          style={{ '--head': headOf(art) } as CSSProperties}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            back.current?.();
            back.current = null;
          }}
          {...(text ? {} : { 'aria-describedby': undefined })}
        >
          <div className={css.sheet}>
            <header className={css.head} data-head data-close={corner ? '' : undefined}>
              <Base.Title>{title}</Base.Title>
              <Picture name={art} />
            </header>
            {(text || children) && (
              <div className={css.body}>
                {text && <Base.Description className={css.dialogText}>{text}</Base.Description>}
                {children}
              </div>
            )}
            {actions && <footer className={css.dialogActions}>{actions}</footer>}
            {corner && <div className={css.close}>{corner}</div>}
          </div>
        </Base.Content>
        {open && from.current && <Wire from={from.current} box={box} color={headOf(art)} />}
      </Base.Portal>
    </Base.Root>
  );
}

interface Question {
  title: string;
  text?: ReactNode;
  /** Says what happens: "Move to Recycle Bin", never "OK". */
  yes: string;
  no?: string;
  /** A third way out, such as "Don't save". */
  other?: string;
  danger?: boolean;
  /** Enter does it right away. Only for something that can be undone. Otherwise Enter is the way out. */
  enter?: boolean;
  art?: PictureName;
}
type Answer = 'yes' | 'no' | 'other';
interface Asked {
  question: Question | null;
  /** Goes up with every question. */
  count: number;
  settle: (answer: Answer) => void;
}
const useQuestion = create<Asked>(() => ({ question: null, count: 0, settle: () => {} }));
/** `if ((await askPerson({ title, yes: 'Go back' })) === 'yes') ...` */
export const askPerson = (question: Question): Promise<Answer> =>
  new Promise((resolve) => {
    useQuestion.getState().settle('no');
    useQuestion.setState((before) => ({
      question,
      count: before.count + 1,
      settle: (answer) => {
        useQuestion.setState({ question: null, settle: () => {} });
        resolve(answer);
      },
    }));
  });
export function QuestionHost() {
  const { question, count, settle } = useQuestion();
  return (
    // A question that takes the place of another is read aloud, and the keyboard starts at its way out.
    <Dialog
      key={count}
      open={question !== null}
      onClose={() => settle('no')}
      title={question?.title ?? ''}
      text={question?.text}
      art={question?.art ?? (question?.danger ? 'careful' : 'ask')}
      actions={
        <>
          <Button look="quiet" onClick={() => settle('no')}>
            {question?.no ?? 'Cancel'}
          </Button>
          {question?.other && <Button onClick={() => settle('other')}>{question.other}</Button>}
          <Button
            look={question?.danger ? 'danger' : 'primary'}
            autoFocus={question?.enter}
            onClick={() => settle('yes')}
          >
            {question?.yes}
          </Button>
        </>
      }
    />
  );
}
