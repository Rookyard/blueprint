/** A small dialog that asks for a word or two: the name of a branch, the address of a server. */
import { Tooltip } from 'radix-ui';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { create } from 'zustand';
import { Button, Dialog, TextField } from '../../ui';
import { BranchSwitcher } from './BranchSwitcher';

interface Field {
  name: string;
  label: string;
  value?: string;
  help?: ReactNode;
  placeholder?: string;
  code?: boolean;
  /** What's wrong with it, or nothing. */
  check?: (value: string) => string | undefined;
}
interface Question {
  title: string;
  text?: ReactNode;
  fields: Field[];
  yes: string;
}
type Answers = Record<string, string>;
const usePrompt = create<{ question: Question | null; settle: (answers: Answers | null) => void }>(() => ({
  question: null,
  settle: () => {},
}));

let mounted = false;
/** Dialogs of this feature have a place of their own in the page, so they open from anywhere. */
export function mountDialogs(): void {
  if (mounted) return;
  mounted = true;
  const place = document.createElement('div');
  document.body.append(place);
  createRoot(place).render(
    <Tooltip.Provider delayDuration={450} skipDelayDuration={250}>
      <PromptHost />
      <BranchSwitcher />
    </Tooltip.Provider>,
  );
}
/** Null when the person thought better of it. */
export function askFor(question: Question): Promise<Answers | null> {
  mountDialogs();
  return new Promise((resolve) => {
    usePrompt.getState().settle(null);
    usePrompt.setState({
      question,
      settle: (answers) => {
        usePrompt.setState({ question: null, settle: () => {} });
        resolve(answers);
      },
    });
  });
}

/** What git allows in the name of a branch or a tag, in words. */
export function checkName(value: string, taken: string[] = []): string | undefined {
  const name = value.trim();
  if (!name) return 'It needs a name.';
  if (taken.includes(name)) return `${name} is taken already.`;
  if (/\s/.test(name)) return 'No spaces: use a dash instead, like new-dial.';
  // biome-ignore lint/suspicious/noControlCharactersInRegex: git refuses exactly these
  if (/[\x00-\x20~^:?*[\\\x7f]|\.\.|@\{|\/\/|^[-/.]|[/.]$|\.lock$|\/\./.test(name) || name === '@') {
    return "Git doesn't take that name. Letters, numbers, dashes and slashes always work.";
  }
  return undefined;
}

export function PromptHost() {
  const { question, settle } = usePrompt();
  return (
    <Dialog
      open={question !== null}
      onClose={() => settle(null)}
      title={question?.title ?? ''}
      art="git"
      text={question?.text}
    >
      {question && <Form key={question.title} question={question} settle={settle} />}
    </Dialog>
  );
}
function Form({ question, settle }: { question: Question; settle: (answers: Answers | null) => void }) {
  const { fields, yes } = question;
  const [values, setValues] = useState<Answers>(() =>
    Object.fromEntries(fields.map((f) => [f.name, f.value ?? ''])),
  );
  const [tried, setTried] = useState(false);
  const problems = fields.map((f) => f.check?.(values[f.name] ?? ''));
  const send = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (problems.some(Boolean)) return;
    settle(Object.fromEntries(Object.entries(values).map(([name, value]) => [name, value.trim()])));
  };
  useEffect(() => setTried(false), []);
  return (
    <form onSubmit={send} style={{ display: 'grid', gap: 'var(--space-3)' }}>
      {fields.map((field, i) => (
        <TextField
          key={field.name}
          label={field.label}
          value={values[field.name] ?? ''}
          placeholder={field.placeholder}
          code={field.code}
          help={field.help}
          problem={tried ? problems[i] : undefined}
          autoFocus={i === 0}
          onChange={(e) => setValues((old) => ({ ...old, [field.name]: e.target.value }))}
        />
      ))}
      <div
        style={{
          display: 'flex',
          justifyContent: 'flex-end',
          gap: 'var(--space-2)',
          marginTop: 'var(--space-2)',
        }}
      >
        <Button look="quiet" onClick={() => settle(null)}>
          Cancel
        </Button>
        <Button look="primary" type="submit">
          {yes}
        </Button>
      </div>
    </form>
  );
}
