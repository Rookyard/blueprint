import { type CSSProperties, useEffect, useId, useMemo, useRef, useState } from 'react';
import { baseName } from '../../../../shared';
import { Button, useActor, When, Who } from '../../../ui';
import { type BufferInfo, saveFile } from '../buffers';
import { type Choice, type Place, putTogether } from '../buffers/merge';
import code from '../code/Code.module.css';
import { Row } from '../code/Row';
import { type TokenLine, useTokens } from '../code/tokens';
import type { Session } from '../view/session';
import css from './Editor.module.css';

/** Lines of the text around a place, so it's clear where it is. */
const AROUND = 2;

/** The same lines, changed by two. Both versions side by side, and the person picks for each. */
export function Compare({ session, clash }: { session: Session; clash: NonNullable<BufferInfo['clash']> }) {
  const { buffer, path } = session;
  // Typing goes on in the editor behind this only after it's closed, so one look is enough.
  const merge = useMemo(() => (clash ? buffer.compare() : null), [buffer, clash]);
  const [choices, setChoices] = useState<Array<Choice | undefined>>([]);
  const them = useActor(clash.actor);
  const mine = useTokens(path, buffer.text);
  const theirs = useTokens(path, clash.theirs);
  const places = useMemo(() => merge?.pieces.filter((p): p is Place => p.kind === 'place') ?? [], [merge]);
  const box = useRef<HTMLElement>(null);
  useEffect(() => box.current?.querySelector<HTMLElement>('input')?.focus(), []);
  if (!merge) return null;

  const chosen = places.filter((_, i) => choices[i]).length;
  const close = () => {
    session.set({ comparing: false });
    session.view?.focus();
  };
  const all = (choice: Choice) => setChoices(places.map(() => choice));
  const finish = () => {
    buffer.settle(putTogether(merge.pieces, choices));
    close();
    void saveFile(path);
  };
  const many = places.length > 1;
  return (
    <section
      ref={box}
      className={css.compare}
      aria-label={`Two versions of ${baseName(path)}`}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
      }}
    >
      <header className={css.compareHead}>
        <div>
          <h2>
            You and {them.name} changed the same lines in {many ? `${places.length} places` : 'one place'}
          </h2>
          <p>Pick what to keep. Everything else from both of you is already together.</p>
        </div>
        {many && (
          <div className={css.compareQuick}>
            <Button onClick={() => all('mine')}>All of mine</Button>
            <Button onClick={() => all('theirs')}>All of theirs</Button>
          </div>
        )}
      </header>
      <div className={css.places}>
        {places.map((place, index) => (
          <PlaceView
            // biome-ignore lint/suspicious/noArrayIndexKey: places keep their order
            key={index}
            title={many ? `Place ${index + 1}` : 'Which one stays?'}
            place={place}
            mine={mine}
            theirs={theirs}
            clash={clash}
            choice={choices[index]}
            onChoose={(choice) => setChoices((old) => places.map((_, i) => (i === index ? choice : old[i])))}
          />
        ))}
      </div>
      <footer className={css.compareFoot}>
        <p>{many ? `${chosen} of ${places.length} chosen` : ''}</p>
        <Button look="quiet" onClick={close}>
          Later
        </Button>
        <Button look="primary" disabled={chosen < places.length} onClick={finish}>
          Keep these and save
        </Button>
      </footer>
    </section>
  );
}

function PlaceView({
  title,
  place,
  mine,
  theirs,
  clash,
  choice,
  onChoose,
}: {
  title: string;
  place: Place;
  mine: TokenLine[];
  theirs: TokenLine[];
  clash: NonNullable<BufferInfo['clash']>;
  choice: Choice | undefined;
  onChoose: (choice: Choice) => void;
}) {
  const name = useId();
  const radio = (value: Choice) => (
    <input
      type="radio"
      id={`${name}${value}`}
      name={name}
      checked={choice === value}
      onChange={() => onChoose(value)}
    />
  );
  return (
    <fieldset style={{ margin: 0, padding: 0, border: 0 }}>
      <legend className={css.placeTitle}>
        <h3>{title}</h3>
        <span>line {place.mineAt + 1}</span>
      </legend>
      <div className={css.versions}>
        <label className={css.version} htmlFor={`${name}mine`}>
          <span>
            {radio('mine')}
            <Who actor={{ kind: 'you' }} />
            <time>not saved yet</time>
          </span>
          <Version lines={mine} at={place.mineAt} count={place.mine.length} />
        </label>
        <label className={css.version} htmlFor={`${name}theirs`}>
          <span>
            {radio('theirs')}
            <Who actor={clash.actor} />
            <When at={clash.at} />
          </span>
          <Version lines={theirs} at={place.theirsAt} count={place.theirs.length} />
        </label>
      </div>
      <label className={css.both} htmlFor={`${name}both`}>
        {radio('both')}
        Keep both, yours first
      </label>
    </fieldset>
  );
}
function Version({ lines, at, count }: { lines: TokenLine[]; at: number; count: number }) {
  const first = Math.max(0, at - AROUND);
  const last = Math.min(lines.length, at + count + AROUND);
  return (
    <pre className={code.scroll} style={{ height: 'auto', '--digits': 3 } as CSSProperties}>
      <code>
        {count === 0 && <p className={css.versionEmpty}>These lines are gone in this version.</p>}
        {lines.slice(first, last).map((line, i) => {
          const number = first + i;
          return (
            <Row
              key={number}
              line={line}
              number={number + 1}
              signs
              tone={number >= at && number < at + count ? 'changed' : undefined}
            />
          );
        })}
      </code>
    </pre>
  );
}
