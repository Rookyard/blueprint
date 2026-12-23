/** Writing on a piece of tracing paper: the form looks like the note it's going to be. */
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { NoteKind } from '../../../../shared';
import { api } from '../../../api';
import { useGraph } from '../../../state/graph';
import { useProject } from '../../../state/project';
import { Button, Choice, Dialog, Keys, toast, toastError, useActor } from '../../../ui';
import { goTo } from '../../../workspace/store';
import { kindColor, kindWord } from '../card/facts';
import { noteKinds } from '../sheet/kinds';
import { useWriting, type WriteJob } from './open';
import { PlacePicker } from './PlacePicker';
import { type Place, placeFor } from './places';
import css from './WriteDialog.module.css';

interface Words {
  kind: NoteKind;
  title: string;
  body: string;
}
/** Closing by accident, or a crash, costs nothing: the words wait here until they're saved or cancelled. */
const DRAFTS = 'note-drafts';
const drafts = {
  all(): Record<string, Words> {
    try {
      return JSON.parse(localStorage.getItem(DRAFTS) ?? '{}') as Record<string, Words>;
    } catch {
      return {};
    }
  },
  // Two projects can have files with the same name.
  key: (key: string) => `${useProject.getState().current?.id ?? ''} ${key}`,
  get: (key: string): Words | undefined => drafts.all()[drafts.key(key)],
  set(key: string, words: Words | null) {
    const { [drafts.key(key)]: _old, ...rest } = drafts.all();
    try {
      localStorage.setItem(DRAFTS, JSON.stringify(words ? { ...rest, [drafts.key(key)]: words } : rest));
    } catch {
      // Storage is full or off. The words are still in the dialog.
    }
  },
};
const close = () => useWriting.setState({ job: null });

export function WriteDialog() {
  const job = useWriting((s) => s.job);
  return (
    <Dialog
      open={job !== null}
      onClose={close}
      title={job?.note ? 'Edit this note' : 'Write a note'}
      art="note"
      className={css.dialog}
    >
      {job && <Form key={jobKey(job)} job={job} />}
    </Dialog>
  );
}
const idOf = (job: WriteJob) => {
  if (job.note) return job.note.symbolId ?? job.note.path;
  return job.target ? ('symbolId' in job.target ? job.target.symbolId : job.target.path) : null;
};
const jobKey = (job: WriteJob) => (job.note ? `edit ${job.note.id}` : `new ${idOf(job) ?? ''}`);

function Form({ job }: { job: WriteJob }) {
  const graph = useGraph((s) => s.graph);
  const me = useActor(job.note?.author ?? { kind: 'you' });
  const key = jobKey(job);
  const [words, setWords] = useState<Words>(
    () =>
      drafts.get(key) ??
      (job.note
        ? { kind: job.note.kind, title: job.note.title, body: job.note.body }
        : { kind: 'why', title: '', body: '' }),
  );
  const given = idOf(job);
  const [picked, setPicked] = useState<Place | null>(null);
  const [saving, setSaving] = useState(false);
  const title = useRef<HTMLInputElement>(null);
  const place = picked ?? (given ? placeFor(graph, given) : null);
  const kind = noteKinds.find((k) => k.value === words.kind) ?? noteKinds[0];
  const empty = !words.title.trim() && !words.body.trim();
  const hasPlace = place !== null;

  useEffect(() => {
    if (hasPlace) title.current?.focus();
  }, [hasPlace]);

  const change = (patch: Partial<Words>) => {
    const next = { ...words, ...patch };
    setWords(next);
    drafts.set(key, next);
  };
  const save = async () => {
    if (empty) return title.current?.focus();
    if (saving || !place) return;
    setSaving(true);
    try {
      const note = job.note
        ? await api.notes.edit(job.note.id, words)
        : await api.notes.add({
            path: place.path,
            symbolId: place.kind === 'file' ? null : place.id,
            ...words,
          });
      drafts.set(key, null);
      close();
      if (!job.note) {
        toast(`Your note is on ${place.name}.`, {
          action: { label: 'Show it', run: () => goTo({ noteId: note.id }) },
        });
      }
    } catch (error) {
      setSaving(false);
      toastError(error);
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    e.stopPropagation();
    void save();
  };

  if (!place) {
    return <PlacePicker label="What is it about?" onPick={setPicked} />;
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Ctrl+Enter works from every field in here
    <div className={css.form} onKeyDown={onKeyDown}>
      <p className={css.about}>
        <span className={css.pin} style={{ background: kindColor[place.kind] }} aria-hidden="true" />
        <span className="code">{place.name}</span>
        <small>{place.kind === 'file' ? place.detail : `${kindWord[place.kind]} in ${place.detail}`}</small>
      </p>
      <Choice
        label="What kind of note"
        value={words.kind}
        options={noteKinds.map(({ value, label }) => ({ value, label }))}
        onChange={(value) => change({ kind: value })}
      />
      <div className={css.paper}>
        <span className={css.tape} style={{ background: me.color }} aria-hidden="true" />
        <input
          ref={title}
          className={`${css.title} voice`}
          aria-label="In a few words"
          placeholder="In a few words"
          maxLength={200}
          value={words.title}
          onChange={(e) => change({ title: e.target.value })}
        />
        <textarea
          className={`${css.text} voice`}
          aria-label="The rest of the note"
          placeholder={kind?.asks}
          rows={7}
          value={words.body}
          onChange={(e) => change({ body: e.target.value })}
        />
      </div>
      <div className={css.actions}>
        <small>
          Markdown works here, and <code>names</code> in backticks become links.
        </small>
        <Button
          look="quiet"
          onClick={() => {
            drafts.set(key, null);
            close();
          }}
        >
          Cancel
        </Button>
        <Button
          look="primary"
          onClick={() => void save()}
          disabled={saving}
          waits={empty && 'Write a few words first'}
        >
          Save note <Keys keys="Ctrl+Enter" />
        </Button>
      </div>
    </div>
  );
}
