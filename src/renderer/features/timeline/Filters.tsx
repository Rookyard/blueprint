/** Narrows the line down: by who, by words, to pinned points, to one file or function. */
import { CaretDown, FlagPennant, FloppyDisk, MagnifyingGlass, X } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { baseName, type HistoryFilter, nameOfSymbol } from '../../../shared';
import { useAgents } from '../../state/agents';
import { useSettings } from '../../state/settings';
import { Button, cx, IconButton, Menu, Tooltip } from '../../ui';
import { useKeysOf } from '../../workspace/keys';
import { setFilter, useTimeline } from './store';
import css from './Timeline.module.css';

const say = (actor: HistoryFilter['actor']) =>
  actor === undefined ? 'all' : typeof actor === 'string' ? actor : `agent:${actor.agentId}`;

export function Filters({ onSave }: { onSave: () => void }) {
  const saveKeys = useKeysOf('timeline.save');
  const filter = useTimeline((s) => s.filter);
  const agents = useAgents((s) => s.connected);
  const me = useSettings((s) => s.name);
  const [text, setText] = useState(filter.text ?? '');
  const typed = useRef(text);

  // Words come from the field, except when the filter was cleared or set from elsewhere.
  useEffect(() => {
    if ((filter.text ?? '') !== typed.current) {
      typed.current = filter.text ?? '';
      setText(typed.current);
    }
  }, [filter.text]);
  useEffect(() => {
    if (text === typed.current) return;
    const timer = setTimeout(() => {
      typed.current = text;
      setFilter({ text });
    }, 160);
    return () => clearTimeout(timer);
  }, [text]);

  const whose = [
    { value: 'all', label: 'Everyone' },
    { value: 'you', label: me || 'You' },
    ...(agents.length !== 1 ? [{ value: 'agents', label: 'All agents' }] : []),
    ...agents.map((a) => ({ value: `agent:${a.id}`, label: a.name })),
    { value: 'outside', label: 'Other programs' },
  ];
  return (
    <div className={css.filters}>
      <div className={css.search}>
        <MagnifyingGlass size={15} aria-hidden="true" />
        <input
          type="text"
          value={text}
          placeholder="Find a change"
          aria-label="Find a change by words, file or function"
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && text) {
              e.stopPropagation();
              setText('');
            }
          }}
        />
        {text && <IconButton icon={X} size="s" label="Clear" onClick={() => setText('')} />}
      </div>
      <div className={css.filterRow}>
        <Menu
          items={whose.map(({ value, label }) => ({
            label,
            checked: value === say(filter.actor),
            run: () =>
              setFilter({
                actor:
                  value === 'all'
                    ? undefined
                    : value.startsWith('agent:')
                      ? { agentId: value.slice(6) }
                      : (value as 'you' | 'agents' | 'outside'),
              }),
          }))}
        >
          <Button look="quiet" className={cx(css.whose, filter.actor && css.on)}>
            <span>{whose.find((w) => w.value === say(filter.actor))?.label ?? 'One agent'}</span>
            <CaretDown size={11} aria-hidden="true" />
          </Button>
        </Menu>
        <IconButton
          icon={FlagPennant}
          label={filter.pinnedOnly ? 'Show everything' : 'Only pinned points'}
          pressed={Boolean(filter.pinnedOnly)}
          onClick={() => setFilter({ pinnedOnly: !filter.pinnedOnly })}
        />
        <span className={css.space} />
        <Tooltip text="Come back to how things are now, whenever you like" keys={saveKeys}>
          <Button icon={FloppyDisk} onClick={onSave} aria-label="Save this point">
            <span>
              Save<span className={css.wide}> this point</span>
            </span>
          </Button>
        </Tooltip>
      </div>
      {(filter.path || filter.symbolId || filter.sessionId) && (
        <div className={css.chips}>
          {filter.symbolId && (
            <Chip
              kind="Function"
              text={nameOfSymbol(filter.symbolId)}
              onRemove={() => setFilter({ symbolId: undefined })}
            />
          )}
          {filter.path && (
            <Chip kind="File" text={baseName(filter.path)} onRemove={() => setFilter({ path: undefined })} />
          )}
          {filter.sessionId && (
            <Chip kind="Only" text="one conversation" onRemove={() => setFilter({ sessionId: undefined })} />
          )}
        </div>
      )}
    </div>
  );
}
function Chip({ kind, text, onRemove }: { kind: string; text: string; onRemove: () => void }) {
  return (
    <span className={css.chip}>
      <span>{kind}</span>
      <b>{text}</b>
      <IconButton icon={X} size="s" label={`Stop showing only ${text}`} onClick={onRemove} />
    </span>
  );
}
