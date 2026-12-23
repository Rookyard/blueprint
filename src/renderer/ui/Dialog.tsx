import { Dialog as Base } from 'radix-ui';
import { type ReactNode, useRef } from 'react';
import { create } from 'zustand';
import { Button } from './Button';
import { cx } from './cx';
import { rememberFocus } from './focus-back';
import css from './Surface.module.css';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** One or two sentences. Read aloud when the dialog opens. */
  text?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
}
export function Dialog({ open, onClose, title, text, children, actions, className }: DialogProps) {
  // Read while drawing, before a field in the dialog can take the keyboard for itself.
  const back = useRef<(() => void) | null>(null);
  if (open) back.current ??= rememberFocus();
  return (
    <Base.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Base.Portal>
        <Base.Overlay className={css.shade} />
        <Base.Content
          className={cx(css.dialog, className)}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            back.current?.();
            back.current = null;
          }}
          {...(text ? {} : { 'aria-describedby': undefined })}
        >
          <Base.Title>{title}</Base.Title>
          {text && <Base.Description className={css.dialogText}>{text}</Base.Description>}
          {children}
          {actions && <div className={css.dialogActions}>{actions}</div>}
        </Base.Content>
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
}
type Answer = 'yes' | 'no' | 'other';
const useQuestion = create<{ question: Question | null; settle: (answer: Answer) => void }>(() => ({
  question: null,
  settle: () => {},
}));
/** `if ((await askPerson({ title, yes: 'Go back' })) === 'yes') ...` */
export const askPerson = (question: Question): Promise<Answer> =>
  new Promise((resolve) => {
    useQuestion.getState().settle('no');
    useQuestion.setState({
      question,
      settle: (answer) => {
        useQuestion.setState({ question: null, settle: () => {} });
        resolve(answer);
      },
    });
  });
export function QuestionHost() {
  const { question, settle } = useQuestion();
  return (
    <Dialog
      open={question !== null}
      onClose={() => settle('no')}
      title={question?.title ?? ''}
      text={question?.text}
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
