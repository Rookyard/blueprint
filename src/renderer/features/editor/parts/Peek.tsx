import { X } from '@phosphor-icons/react';
import { Popover } from 'radix-ui';
import { Fragment, type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { baseName, folderOf, type Location, type ProjectPath } from '../../../../shared';
import { api } from '../../../api';
import { IconButton } from '../../../ui';
import { goTo } from '../../../workspace/store';
import { bufferAt } from '../buffers';
import { loadLanguage } from '../code/languages';
import { Pieces } from '../code/Row';
import { markInside, parse, type TokenLine, toLines } from '../code/tokens';
import type { Session, SessionUi } from '../view/session';
import css from './Editor.module.css';

/** Reads the lines once per file. A hundred files is more than anyone goes through by hand. */
async function linesOf(places: Location[], saved: boolean): Promise<Map<Location, TokenLine>> {
  const found = new Map<Location, TokenLine>();
  const paths = [...new Set(places.map((p) => p.path))].slice(0, 100);
  await Promise.all(
    paths.map(async (path) => {
      const buffer = saved ? undefined : bufferAt(path);
      const [text, support] = await Promise.all([
        buffer?.text ??
          api.files.read(path).then(
            (file) => file.text,
            () => null,
          ),
        loadLanguage(path),
      ]);
      if (!text) return;
      const all = toLines(text, support ? parse(text, support).tree : null);
      for (const place of places) {
        if (place.path !== path) continue;
        const { start, end } = place.range;
        const line = all[start.line - 1] ?? [];
        const words = line.map((t) => t.text).join('');
        const indent = words.length - words.trimStart().length;
        // A use can span a whole call. The name at its start is the part to look at.
        const named = /^<?[\w$.]+/.exec(words.slice(start.column))?.[0].length ?? 1;
        const stop = Math.min(end.line === start.line ? end.column : words.length, start.column + named);
        const marked = markInside(line, stop > start.column ? [[start.column, stop]] : [], css.found ?? '');
        let left = indent;
        found.set(
          place,
          marked.flatMap((t) => {
            const cut = Math.min(left, t.text.length);
            left -= cut;
            return cut === t.text.length ? [] : [{ ...t, text: t.text.slice(cut) }];
          }),
        );
      }
    }),
  );
  return found;
}

/** Everywhere something is used, right where the person is. Arrows move, Enter goes there. */
export function Peek({ session, peek }: { session: Session; peek: NonNullable<SessionUi['peek']> }) {
  const { view } = session;
  const groups = useMemo(() => {
    const byFile = new Map<ProjectPath, Location[]>();
    // This file first: that's where the person already is.
    const own = (p: Location) => Number(p.path !== session.path);
    const sorted = [...peek.places].sort(
      (a, b) => own(a) - own(b) || a.path.localeCompare(b.path) || a.range.start.line - b.range.start.line,
    );
    for (const place of sorted) byFile.set(place.path, [...(byFile.get(place.path) ?? []), place]);
    return [...byFile];
  }, [peek, session.path]);
  const places = useMemo(() => groups.flatMap(([, list]) => list), [groups]);
  const [lines, setLines] = useState<Map<Location, TokenLine>>(new Map());
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    let current = true;
    void linesOf(places, peek.saved ?? false).then((found) => current && setLines(found));
    return () => {
      current = false;
    };
  }, [places, peek.saved]);
  useEffect(() => {
    list.current?.querySelector(`[id="${id}-${at}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [at, id]);

  if (!view) return null;
  const close = () => {
    session.set({ peek: null });
    view.focus();
  };
  const go = (place: Location | undefined) => {
    if (!place) return;
    session.set({ peek: null });
    goTo({ ...place, saved: peek.saved });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
    if (step) setAt((n) => Math.max(0, Math.min(places.length - 1, n + step)));
    else if (e.key === 'Home') setAt(0);
    else if (e.key === 'End') setAt(places.length - 1);
    else if (e.key === 'Enter') go(places[at]);
    else return;
    e.preventDefault();
  };
  const anchor = {
    getBoundingClientRect: () => {
      const coords = view.coordsAtPos(Math.min(peek.at, view.state.doc.length));
      const box = view.dom.getBoundingClientRect();
      return coords
        ? new DOMRect(coords.left, coords.top, 1, coords.bottom - coords.top)
        : new DOMRect(box.left + 60, box.top + 60, 1, 1);
    },
  };
  const count = places.length;
  let index = -1;
  return (
    <Popover.Root open onOpenChange={(open) => !open && close()}>
      <Popover.Anchor virtualRef={{ current: anchor }} />
      <Popover.Portal>
        <Popover.Content
          className={css.peek}
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          aria-label={peek.title}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            list.current?.focus();
          }}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <header className={css.peekHead}>
            <h2>{peek.title}</h2>
            <span>
              {count === 1 ? 'one place' : `${count} places`}
              {groups.length > 1 && ` in ${groups.length} files`}
            </span>
            <IconButton icon={X} label="Close" keys="Esc" size="s" onClick={close} />
          </header>
          <div
            ref={list}
            className={css.peekList}
            role="listbox"
            tabIndex={0}
            aria-label={peek.title}
            aria-activedescendant={`${id}-${at}`}
            onKeyDown={onKeyDown}
          >
            {groups.map(([path, own]) => (
              <Fragment key={path}>
                <div className={css.peekFile} role="presentation">
                  {baseName(path)}
                  <span>{path === session.path ? 'this file' : folderOf(path)}</span>
                </div>
                {own.map((place) => {
                  index++;
                  const mine = index;
                  return (
                    // biome-ignore lint/a11y/useKeyWithClickEvents: the list handles the keyboard
                    <div
                      key={`${place.range.start.line}:${place.range.start.column}`}
                      id={`${id}-${mine}`}
                      className={css.peekRow}
                      role="option"
                      tabIndex={-1}
                      aria-selected={mine === at}
                      onClick={() => go(place)}
                    >
                      <span>{place.range.start.line}</span>
                      <span>
                        <Pieces line={lines.get(place) ?? []} />
                      </span>
                    </div>
                  );
                })}
              </Fragment>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
