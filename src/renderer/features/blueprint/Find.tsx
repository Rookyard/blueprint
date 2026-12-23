/** Type to find a box, a file or an area, and jump there. */
import { MagnifyingGlass } from '@phosphor-icons/react';
import fuzzysort from 'fuzzysort';
import { type CSSProperties, type RefObject, useEffect, useId, useMemo, useRef, useState } from 'react';
import { cx, Keys } from '../../ui';
import { useKeysOf } from '../../workspace/keys';
import css from './Find.module.css';
import { kindIcon } from './kindIcon';
import type { Atlas } from './model/atlas';
import { type BoxKind, shortPath } from './model/scene';
import type { Scope } from './model/scope';
import { kindWord } from './model/words';
import { kindColor } from './sheet';

export interface Found {
  id: string;
  name: string;
  where: string;
  kind: BoxKind;
}
/** Everything that can be found, with functions before plain values. */
export function findable(atlas: Atlas): Found[] {
  const { graph } = atlas;
  return [
    ...Object.values(graph.symbols)
      .filter((s) => s.kind !== 'file')
      .map((s) => ({
        id: s.id,
        name: s.name,
        where: shortPath(s.path),
        kind: s.kind as BoxKind,
      })),
    ...Object.keys(graph.files).map((path) => ({
      id: path,
      name: path.split('/').pop() ?? path,
      where: shortPath(path),
      kind: 'file' as const,
    })),
    ...graph.areas.map((a) => ({ id: a.id, name: a.name, where: a.folder, kind: 'area' as const })),
  ];
}
export function search(things: Found[], text: string): Found[] {
  const words = text.trim();
  if (!words) return [];
  const plain = (kind: BoxKind) => (kind === 'type' || kind === 'value' ? 0.85 : 1);
  return fuzzysort
    .go(words, things, {
      keys: ['name', 'where'],
      limit: 40,
      threshold: 0.3,
      scoreFn: (r) => Math.max(r[0]?.score ?? 0, (r[1]?.score ?? 0) * 0.55) * plain(r.obj.kind),
    })
    .slice(0, 12)
    .map((r) => r.obj);
}

interface Props {
  atlas: Atlas;
  inputRef: RefObject<HTMLInputElement | null>;
  onGo: (scope: Scope, select?: string | null) => void;
}
export function Find({ atlas, inputRef, onGo }: Props) {
  const keys = useKeysOf('blueprint.find');
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const things = useMemo(() => (open ? findable(atlas) : []), [open, atlas]);
  const results = useMemo(() => search(things, text), [things, text]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    addEventListener('pointerdown', away, true);
    return () => removeEventListener('pointerdown', away, true);
  }, [open]);

  const pick = (found: Found | undefined) => {
    if (!found) return;
    setOpen(false);
    setText('');
    inputRef.current?.blur();
    if (found.kind === 'area') onGo({ at: 'area', area: found.id });
    else if (found.kind === 'file' || !found.id.includes('#')) onGo({ at: 'file', path: found.id });
    else onGo({ at: 'box', id: found.id });
  };
  const showing = open && text.trim().length > 0;
  return (
    <div className={css.find} ref={box}>
      <MagnifyingGlass size={15} aria-hidden="true" />
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label="Find a box"
        aria-expanded={showing}
        aria-controls={`${id}-list`}
        aria-activedescendant={showing && results[at] ? `${id}-${at}` : undefined}
        aria-autocomplete="list"
        placeholder="Find a box"
        spellCheck={false}
        autoComplete="off"
        value={text}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value);
          setAt(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setAt((i) => Math.min(results.length - 1, i + 1));
          else if (e.key === 'ArrowUp') setAt((i) => Math.max(0, i - 1));
          else if (e.key === 'Enter') pick(results[at]);
          else if (e.key === 'Escape') {
            if (text) setText('');
            else e.currentTarget.blur();
          } else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      {!text && keys && <Keys keys={keys} />}
      {showing && (
        <div className={css.results}>
          {results.length === 0 && <p>Nothing called “{text.trim()}” in this project.</p>}
          <div role="listbox" id={`${id}-list`} aria-label="Boxes">
            {results.map((r, i) => {
              const Glyph = kindIcon(r.kind);
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: the keys are handled in the field
                <div
                  key={r.id}
                  id={`${id}-${i}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={i === at}
                  className={css.result}
                  style={{ '--kind': kindColor(r.kind) } as CSSProperties}
                  onPointerMove={() => setAt(i)}
                  onClick={() => pick(r)}
                >
                  <Glyph size={14} aria-hidden="true" />
                  <span className={cx('code', css.name)}>{r.name}</span>
                  <span className="visually-hidden">{kindWord(r.kind, r.name)}</span>
                  <small>{r.where}</small>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
