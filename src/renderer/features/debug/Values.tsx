/** Values you can look into: a tree that works with the mouse, the arrow keys and a screen reader. */
import { CaretRight, X } from '@phosphor-icons/react';
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { DebugLanguage, DebugValue } from '../../../shared';
import { api } from '../../api';
import { cx, IconButton, type MenuItem, RightClickMenu, toast, toastError } from '../../ui';
import { currentSession } from './actions';
import { changeValue, type Inside, openValue, readMore, useLook, watch, workOut } from './look';
import css from './Values.module.css';

/** Where a tree gets what's inside its values. */
export interface Source {
  inside: Record<string, Inside>;
  open: Record<string, boolean>;
  toggle: (way: string, ref: string, open: boolean) => void;
  more: (ref: string) => void;
  before?: Record<string, string>;
}
/** The program as it stands: shared, so a value that was opened stays open at the next stop. */
export function useStopSource(): Source {
  const inside = useLook((s) => s.inside);
  const open = useLook((s) => s.open);
  const before = useLook((s) => s.before);
  return useMemo(
    () => ({
      inside,
      open,
      before,
      toggle: (way, ref, next) => void openValue(way, ref, next).catch(toastError),
      more: (ref) => void readMore(ref).catch(toastError),
    }),
    [inside, open, before],
  );
}
/** For a value that stands by itself, like one the program wrote down. */
export function useOwnSource(sessionId: string, start: Record<string, boolean> = {}): Source {
  const [inside, setInside] = useState<Source['inside']>({});
  const [open, setOpen] = useState(start);
  const read = async (ref: string, way?: string) => {
    const old = inside[ref]?.values ?? [];
    try {
      const found = await api.debug.inside(sessionId, ref, old.length, 100);
      setInside((s) => ({ ...s, [ref]: { values: [...old, ...found.values], more: found.more } }));
    } catch (error) {
      // Its program is gone, most likely. An open arrow with nothing below would say it's empty.
      if (way !== undefined) setOpen((s) => ({ ...s, [way]: false }));
      toastError(error);
    }
  };
  return {
    inside,
    open,
    toggle: (way, ref, next) => {
      setOpen((s) => ({ ...s, [way]: next }));
      if (next && !inside[ref]) void read(ref, way);
    },
    more: (ref) => void read(ref),
  };
}

export interface Root {
  way: string;
  value: DebugValue;
  /** The value it's in, for giving it another one. */
  parent?: string;
  /** Opens by itself. */
  open?: boolean;
  /** A heading, like "Local", and not a value. */
  scope?: boolean;
  problem?: string;
  onRemove?: () => void;
}
interface Row extends Root {
  depth: number;
  isOpen: boolean;
  /** Names from the first value down to this one, for writing it as code. */
  names: Array<{ name: string; list: boolean }>;
  more?: string;
  empty?: boolean;
}
function rowsOf(roots: Root[], source: Source): Row[] {
  const rows: Row[] = [];
  const add = (root: Root, depth: number, names: Row['names'], inList: boolean) => {
    const { way, value } = root;
    const isOpen = value.ref !== null && !value.lazy && (source.open[way] ?? root.open ?? false);
    const here = root.scope ? names : [...names, { name: value.name, list: inList }];
    rows.push({ ...root, depth, isOpen, names: here });
    const inside = isOpen && value.ref ? source.inside[value.ref] : undefined;
    if (!inside || !value.ref) return;
    const list = value.type !== undefined && /^(array|list|tuple|\[)/i.test(value.type);
    for (const one of inside.values) {
      add({ way: `${way}\n${one.name}`, value: one, parent: value.ref }, depth + 1, here, list);
    }
    if (inside.more || inside.values.length === 0) {
      rows.push({
        way: `${way}\n…`,
        value: { ref: null, name: '', value: '' },
        depth: depth + 1,
        isOpen: false,
        names: here,
        ...(inside.more ? { more: value.ref } : { empty: true }),
      });
    }
  };
  for (const root of roots) add(root, 0, [], false);
  return rows;
}
/** `brews[0].name`, or `row["name"]` where dots don't reach. */
export function asCode(names: Row['names'], language: DebugLanguage | undefined): string {
  return names
    .map(({ name, list }, index) => {
      const bare = name.replace(/^(['"])(.*)\1$/, '$2');
      if (index === 0) return name;
      if (language === 'ruby' && name.startsWith('@')) return `.instance_variable_get(:${name})`;
      if (list || /^\d+$/.test(bare)) return `[${bare}]`;
      if (bare !== name) return `[${name}]`;
      return /^[A-Za-z_$][\w$]*$/.test(name) && language !== undefined
        ? `.${name}`
        : `[${JSON.stringify(name)}]`;
    })
    .join('');
}

const kindOf = (value: DebugValue): string => {
  const text = value.value;
  if (/^["'`]/.test(text)) return 'string';
  if (/^-?[\d.]+(e[+-]?\d+)?n?$|^-?Infinity$|^NaN$/i.test(text)) return 'number';
  if (/^(true|false|null|undefined|None|True|False|nil)$/.test(text)) return 'word';
  return 'thing';
};

export function ValueTree({ label, roots, source }: { label: string; roots: Root[]; source: Source }) {
  const rows = useMemo(() => rowsOf(roots, source), [roots, source]);
  const [at, setAt] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const tree = useRef<HTMLDivElement>(null);
  const stop = rows.some((r) => r.way === at) ? at : rows[0]?.way;

  const focusRow = (index: number) => {
    const row = rows[Math.max(0, Math.min(rows.length - 1, index))];
    if (!row) return;
    setAt(row.way);
    tree.current?.querySelectorAll<HTMLElement>('[role="treeitem"]')[rows.indexOf(row)]?.focus();
  };
  const act = (row: Row) => {
    if (row.more) source.more(row.more);
    else if (row.value.lazy && row.value.ref) {
      void workOut(row.value.ref, row.value.name, row.way).catch(toastError);
    } else if (row.value.ref) source.toggle(row.way, row.value.ref, !row.isOpen);
  };
  const canEdit = (row: Row) =>
    Boolean(row.value.canSet && row.parent) && (currentSession()?.can.setValue ?? false);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target instanceof HTMLInputElement || event.altKey) return;
    const index = rows.findIndex((r) => r.way === stop);
    const row = rows[index];
    if (!row) return;
    if (event.ctrlKey || event.metaKey) {
      if (event.key.toLowerCase() !== 'c' || getSelection()?.toString()) return;
      copy(row.value.value);
    } else if (event.key === 'ArrowDown') focusRow(index + 1);
    else if (event.key === 'ArrowUp') focusRow(index - 1);
    else if (event.key === 'Home') focusRow(0);
    else if (event.key === 'End') focusRow(rows.length - 1);
    else if (event.key === 'ArrowRight') {
      if (row.value.ref && !row.isOpen) act(row);
      else focusRow(index + 1);
    } else if (event.key === 'ArrowLeft') {
      if (row.isOpen) act(row);
      else {
        const parent = rows.slice(0, index).findLastIndex((r) => r.depth < row.depth);
        if (parent >= 0) focusRow(parent);
      }
    } else if (event.key === 'Enter' && canEdit(row) && !row.value.ref) setEditing(row.way);
    else if (event.key === 'Enter' || event.key === ' ') act(row);
    else if (event.key === 'F2' && canEdit(row)) setEditing(row.way);
    else if (event.key === 'Delete' && row.onRemove) row.onRemove();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const menu = (row: Row) => (): MenuItem[] => {
    if (row.scope || row.more || row.empty) return [];
    const code = asCode(row.names, currentSession()?.language);
    return [
      { label: 'Copy the value', keys: 'Ctrl+C', run: () => copy(row.value.value) },
      { label: 'Copy its name', run: () => copy(code) },
      ...(canEdit(row)
        ? [
            {
              label: 'Give it another value',
              keys: 'F2',
              run: () => void setTimeout(() => setEditing(row.way), 40),
            },
          ]
        : []),
      ...(row.onRemove
        ? [{ label: 'Take it off the list', keys: 'Delete', run: row.onRemove }]
        : source.before
          ? [{ label: 'Keep an eye on it', run: () => void watch(code) }]
          : []),
    ];
  };

  return (
    <div ref={tree} role="tree" aria-label={label} className={css.tree} onKeyDown={onKeyDown}>
      {rows.map((row) => {
        const before = source.before?.[row.way];
        const changed =
          !row.scope && before !== undefined && before !== row.value.value && row.value.value !== '';
        const item = (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the tree takes the keys for all of its rows
          <div
            key={row.way}
            role="treeitem"
            aria-level={row.depth + 1}
            aria-expanded={row.value.ref && !row.value.lazy ? row.isOpen : undefined}
            aria-label={sayRow(row, changed)}
            tabIndex={row.way === stop ? 0 : -1}
            className={css.row}
            data-scope={row.scope || undefined}
            data-changed={changed || undefined}
            style={{ paddingLeft: 6 + row.depth * 13 }}
            onFocus={() => setAt(row.way)}
            onClick={(e) => {
              if ((e.target as HTMLElement).closest('input, button')) return;
              if (getSelection()?.toString()) return;
              act(row);
            }}
            onDoubleClick={() => canEdit(row) && !row.value.ref && setEditing(row.way)}
          >
            <span className={css.caret} data-open={row.isOpen}>
              {row.value.ref && !row.value.lazy && <CaretRight size={10} weight="bold" aria-hidden="true" />}
            </span>
            {row.more ? (
              <span className={css.quiet}>Show more</span>
            ) : row.empty ? (
              <span className={css.quiet}>Nothing in it</span>
            ) : row.scope ? (
              <span className={css.scope}>{row.value.name}</span>
            ) : (
              <>
                <span className={cx('code', css.name)}>{row.value.name}</span>
                {editing === row.way ? (
                  <Edit
                    row={row}
                    onDone={() => {
                      setEditing(null);
                      requestAnimationFrame(() => focusRow(rows.indexOf(row)));
                    }}
                  />
                ) : row.problem ? (
                  <span className={css.problem}>{row.problem}</span>
                ) : row.value.lazy ? (
                  <button type="button" tabIndex={-1} className={css.lazy} onClick={() => act(row)}>
                    Work it out
                  </button>
                ) : (
                  <span
                    className={cx('code', css.value)}
                    data-kind={kindOf(row.value)}
                    title={changed ? `It was ${before}` : row.value.type}
                  >
                    {row.value.value}
                  </span>
                )}
              </>
            )}
            {row.onRemove && (
              <span className={css.remove}>
                <IconButton
                  icon={X}
                  size="s"
                  tabIndex={-1}
                  label={`Stop watching ${row.value.name}`}
                  onClick={row.onRemove}
                />
              </span>
            )}
          </div>
        );
        return row.scope || row.more || row.empty ? (
          item
        ) : (
          <RightClickMenu key={row.way} items={menu(row)}>
            {item}
          </RightClickMenu>
        );
      })}
    </div>
  );
}
function sayRow(row: Row, changed: boolean): string {
  if (row.more) return 'Show more';
  if (row.empty) return 'Nothing in it';
  if (row.scope) return row.value.name;
  if (row.problem) return `${row.value.name}: ${row.problem}`;
  if (row.value.lazy) return `${row.value.name}, not worked out yet`;
  return `${row.value.name}: ${row.value.value}${changed ? ', changed' : ''}`;
}
function copy(text: string) {
  navigator.clipboard.writeText(text).then(
    () => toast('Copied.'),
    () => toast("That couldn't be copied.", { tone: 'problem' }),
  );
}

function Edit({ row, onDone }: { row: Row; onDone: () => void }) {
  const field = useRef<HTMLInputElement>(null);
  const over = useRef(false);
  useEffect(() => field.current?.select(), []);
  const finish = (save: boolean) => {
    if (over.current) return;
    over.current = true;
    const text = field.current?.value.trim() ?? '';
    if (save && text && text !== row.value.value && row.parent) {
      changeValue(row.parent, row.value.name, text).catch(toastError);
    }
    onDone();
  };
  return (
    <input
      ref={field}
      className={cx('code', css.edit)}
      aria-label={`New value for ${row.value.name}`}
      defaultValue={row.value.value}
      spellCheck={false}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(true);
        else if (e.key === 'Escape') finish(false);
        else return;
        e.preventDefault();
      }}
      onBlur={() => finish(false)}
    />
  );
}

/** The card under the pointer in the code. */
export function HoverValue({ text, value }: { text: string; value: DebugValue }): ReactNode {
  const sessionId = useLook((s) => s.sessionId) ?? '';
  const way = `hover\n${text}`;
  const source = useOwnSource(sessionId);
  const { toggle } = source;
  // Small things show what's in them right away.
  const first = useRef(toggle);
  useEffect(() => {
    if (value.ref) first.current(way, value.ref, true);
  }, [value.ref, way]);
  const roots = useMemo(() => [{ way, value: { ...value, name: text } }], [way, value, text]);
  return (
    <div className={css.card}>
      <ValueTree label={text} roots={roots} source={source} />
    </div>
  );
}
