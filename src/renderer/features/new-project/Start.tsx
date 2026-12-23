/** Whether it starts on a baseplate, with the files that would make shown while deciding. */
import { type KeyboardEvent, type Ref, useId } from 'react';
import type { Baseplate } from '../../../shared';
import { Choice } from '../../ui';
import { fileIcon } from '../files/public';
import { offered } from './languages';
import type { Picked } from './Language';
import css from './NewProject.module.css';

export type StartOn = 'none' | (string & {}) | null;

export function Start({
  language,
  plates,
  value,
  onChange,
  onNext,
  host,
}: {
  language: Picked;
  /** The ones for this language. */
  plates: Baseplate[];
  value: StartOn;
  onChange: (value: StartOn) => void;
  onNext: () => void;
  host: Ref<HTMLDivElement>;
}) {
  const label = useId();
  const [first] = plates;
  const chosen = plates.find((plate) => plate.id === value) ?? first;
  const name = offered(language ?? null)?.name;
  const several = plates.length > 1;
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLElement)) return;
    event.preventDefault();
    // Enter takes the one it's on, and never gives it back the way Space does.
    if (event.target.dataset.state === 'off') event.target.click();
    onNext();
  };
  return (
    <>
      <div className={css.head}>
        <span id={label} className={css.label}>
          Start on a baseplate
        </span>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter goes on, everything else is the buttons' */}
        <div ref={host} onKeyDown={onKeyDown}>
          {first && (
            <Choice
              label="Start on a baseplate"
              value={value ?? ''}
              onChange={onChange}
              options={[
                ...plates.map((plate) => ({ value: plate.id, label: several ? plate.title : 'Yes' })),
                { value: 'none', label: 'No' },
              ]}
            />
          )}
        </div>
      </div>
      <div className={css.preview} aria-live="polite">
        {!first ? (
          <p>
            {name
              ? `There's none for ${name} yet, so the folder starts empty.`
              : language === null
                ? 'It starts as an empty folder for now.'
                : 'Pick a language to see what it would make.'}
          </p>
        ) : value === 'none' ? (
          <Files paths={['.gitignore']} words={`Only this one, so what ${name} builds stays out of git.`} />
        ) : (
          chosen && <Files paths={chosen.files} />
        )}
      </div>
    </>
  );
}

function Files({ paths, words }: { paths: string[]; words?: string }) {
  return (
    <ul className={css.files} aria-label="Files it makes">
      {paths.map((path) => {
        const Icon = fileIcon(path);
        const folder = path.slice(0, path.lastIndexOf('/') + 1);
        return (
          <li key={path} title={path}>
            <Icon size={13} aria-hidden="true" />
            <code>
              {folder && <span>{folder.length > 14 ? `${folder.split('/')[0]}/…/` : folder}</span>}
              {path.slice(folder.length)}
            </code>
          </li>
        );
      })}
      {words && <li className={css.why}>{words}</li>}
    </ul>
  );
}
