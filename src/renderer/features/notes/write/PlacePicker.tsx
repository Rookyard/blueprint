/** Type to find a function or file, arrow keys to choose. */
import { type KeyboardEvent, useDeferredValue, useId, useMemo, useState } from 'react';
import type { ProjectPath } from '../../../../shared';
import { useGraph } from '../../../state/graph';
import { TextField } from '../../../ui';
import { kindColor, kindWord } from '../card/facts';
import css from './PlacePicker.module.css';
import { findPlaces, type Place } from './places';

export interface PlacePickerProps {
  label: string;
  near?: { path: ProjectPath; name?: string };
  onPick: (place: Place) => void;
}
export function PlacePicker({ label, near, onPick }: PlacePickerProps) {
  const graph = useGraph((s) => s.graph);
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const query = useDeferredValue(text);
  const path = near?.path;
  const name = near?.name;
  const places = useMemo(
    () => findPlaces(graph, query, path ? { path, name } : undefined),
    [graph, query, path, name],
  );
  const id = useId();
  const current = Math.min(at, places.length - 1);

  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
    if (step) {
      e.preventDefault();
      const next = Math.max(0, Math.min(places.length - 1, current + step));
      setAt(next);
      document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const place = places[current];
      if (place) onPick(place);
    }
  };
  return (
    <div className={css.picker}>
      <TextField
        label={label}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setAt(0);
        }}
        onKeyDown={onKeyDown}
        placeholder="Type a name"
        role="combobox"
        aria-expanded="true"
        aria-controls={id}
        aria-activedescendant={places[current] ? `${id}-${current}` : undefined}
        autoFocus
      />
      <div id={id} role="listbox" aria-label="Functions and files" className={css.list}>
        {places.map((place, i) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the field above handles the keys
          <div
            key={place.id}
            id={`${id}-${i}`}
            role="option"
            tabIndex={-1}
            aria-selected={i === current}
            className={css.place}
            onPointerMove={() => setAt(i)}
            onClick={() => onPick(place)}
          >
            <span className={css.pin} style={{ background: kindColor[place.kind] }} aria-hidden="true" />
            <span className="code">{place.name}</span>
            <small>{place.detail}</small>
            <span className="visually-hidden">, {kindWord[place.kind]}</span>
          </div>
        ))}
        {places.length === 0 && <p className={css.none}>Nothing in this project has that name.</p>}
      </div>
    </div>
  );
}
