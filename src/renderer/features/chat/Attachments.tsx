import { ClockCounterClockwise, Function as FunctionIcon, TextAlignLeft, X } from '@phosphor-icons/react';
import type { Picture } from '../../../shared';
import { baseName, nameOfSymbol } from '../../../shared';
import { goTo } from '../../workspace/store';
import { fileIcon } from '../files/public';
import { About } from '../notes/public';
import css from './Attachments.module.css';
import { pictureUrl } from './pictures';
import type { Attachment } from './store';

export function attachmentLabel(a: Attachment): string {
  switch (a.kind) {
    case 'file':
      return baseName(a.path);
    case 'symbol':
      return nameOfSymbol(a.symbolId);
    case 'selection': {
      const { start, end } = a.range;
      const lines = start.line === end.line ? `line ${start.line}` : `lines ${start.line} to ${end.line}`;
      return `${baseName(a.path)}, ${lines}`;
    }
    case 'moment':
      return 'A point on the timeline';
  }
}
function iconFor(a: Attachment) {
  if (a.kind === 'file') return fileIcon(a.path);
  if (a.kind === 'symbol') return FunctionIcon;
  return a.kind === 'selection' ? TextAlignLeft : ClockCounterClockwise;
}
const show = (a: Attachment) => {
  if (a.kind === 'moment') goTo({ momentId: a.momentId });
  else if (a.kind === 'symbol') goTo({ symbolId: a.symbolId }, { preview: true });
  else goTo({ path: a.path, range: a.kind === 'selection' ? a.range : undefined }, { preview: true });
};

/** Small tags for the files and functions that go with a message. */
export function Attachments({ list, onRemove }: { list: Attachment[]; onRemove?: (a: Attachment) => void }) {
  if (list.length === 0) return null;
  return (
    <ul className={css.list} aria-label="Attached">
      {list.map((a) => {
        const Icon = iconFor(a);
        const label = attachmentLabel(a);
        const main = (
          <button type="button" className={css.main} onClick={() => show(a)}>
            <Icon size={13} aria-hidden="true" />
            <span>{label}</span>
          </button>
        );
        return (
          <li key={JSON.stringify(a)} className={css.tag}>
            {a.kind === 'file' ? (
              <About target={{ path: a.path }}>{main}</About>
            ) : a.kind === 'symbol' ? (
              <About target={{ symbolId: a.symbolId }}>{main}</About>
            ) : (
              main
            )}
            {onRemove && (
              <button
                type="button"
                className={css.remove}
                aria-label={`Take off ${label}`}
                onClick={() => onRemove(a)}
              >
                <X size={11} aria-hidden="true" />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Small versions of the pictures that go with a message. */
export function Pictures({ list, onRemove }: { list: Picture[]; onRemove?: (p: Picture) => void }) {
  if (list.length === 0) return null;
  return (
    <ul className={css.pictures} aria-label="Pictures">
      {list.map((p) => (
        <li key={`${p.name} ${p.data.length} ${p.data.slice(-24)}`}>
          <img src={pictureUrl(p)} alt={p.name} />
          {onRemove && (
            <button type="button" aria-label={`Take off ${p.name}`} onClick={() => onRemove(p)}>
              <X size={11} aria-hidden="true" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
