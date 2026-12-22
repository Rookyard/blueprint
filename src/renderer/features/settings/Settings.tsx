import { ArrowCounterClockwise, MagnifyingGlass } from '@phosphor-icons/react';
import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSettings } from '../../state/settings';
import { Button, Select, TextField } from '../../ui';
import { allSettings, type SettingsSection } from '../../workspace/registry';
import { matches, SearchWords } from './Row';
import css from './Settings.module.css';
import { canReset, isUsual, resetSection } from './usual';

const everything: string[] = [];

/** The whole settings screen, the same in the IDE and over the home screen. */
export function Settings({ request }: { request: { section?: string } }) {
  const sections = allSettings();
  const first = sections[0]?.id ?? '';
  const [current, setCurrent] = useState(request.section ?? first);
  const [search, setSearch] = useState('');
  const [nothing, setNothing] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const words = useMemo(() => search.toLowerCase().split(/\s+/).filter(Boolean), [search]);
  const searching = words.length > 0;

  const show = (id: string) => {
    setSearch('');
    setCurrent(id);
    page.current?.scrollTo({ top: 0 });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: each request is new, even for the same section
  useEffect(() => {
    if (request.section) show(request.section);
    field.current?.focus({ preventScroll: true });
  }, [request]);

  // Sections decide by themselves which rows fit a search. What's left empty steps aside.
  // biome-ignore lint/correctness/useExhaustiveDependencies: every new word can hide or show a section
  useLayoutEffect(() => {
    let found = 0;
    for (const element of page.current?.querySelectorAll<HTMLElement>('[data-section]') ?? []) {
      const fits =
        !searching || element.dataset.fits === 'true' || element.querySelector('[data-row]') !== null;
      element.hidden = !fits;
      if (fits) found++;
    }
    setNothing(found === 0);
  }, [searching, words]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'f' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      field.current?.focus();
      field.current?.select();
    }
    if (e.key === 'Escape' && search) {
      e.stopPropagation();
      setSearch('');
    }
  };
  const chosen = sections.find((s) => s.id === current) ?? sections[0];
  const shown = searching ? sections : chosen ? [chosen] : [];

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: listens for Ctrl+F and Escape from anything inside
    <div className={css.frame} onKeyDown={onKeyDown}>
      <div className={css.settings}>
        <div className={css.side}>
          <div className={css.search}>
            <MagnifyingGlass size={15} aria-hidden="true" />
            <TextField
              ref={field}
              label="Search settings"
              quietLabel
              type="search"
              placeholder="Search settings"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <nav className={css.nav} aria-label="Settings">
            {sections.map(({ id, title, icon: Glyph }) => {
              const here = !searching && id === chosen?.id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={here ? 'page' : undefined}
                  onClick={() => show(id)}
                >
                  <Glyph size={16} weight={here ? 'fill' : 'regular'} aria-hidden="true" />
                  {title}
                </button>
              );
            })}
          </nav>
          <div className={css.jump}>
            <Select
              label="Section"
              value={chosen?.id}
              options={sections.map((s) => ({ value: s.id, label: s.title }))}
              onChange={show}
            />
          </div>
        </div>
        <div className={css.page} ref={page}>
          <div className={css.column}>
            {shown.map((section) => (
              <Section key={section.id} section={section} words={words} />
            ))}
            {nothing && (
              <p className={css.nothing} role="status">
                No setting fits “{search.trim()}”. Try another word, like “font” or “theme”.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Section({ section, words }: { section: SettingsSection; words: string[] }) {
  const id = useId();
  const { component: Content, title } = section;
  // A match on the section's own words shows all of it.
  const fits = words.length > 0 && matches(`${title} ${section.keywords ?? ''}`, words);
  const usual = useSettings((s) => isUsual(section.id, s));
  return (
    <section className={css.section} aria-labelledby={id} data-section={section.id} data-fits={fits}>
      <header>
        <h2 id={id}>{title}</h2>
        {canReset(section.id) && !usual && (
          <Button
            look="quiet"
            icon={ArrowCounterClockwise}
            onClick={() => void resetSection(section.id, title)}
          >
            Reset {title.toLowerCase()}
          </Button>
        )}
      </header>
      <SearchWords value={fits ? everything : words}>
        <Content />
      </SearchWords>
    </section>
  );
}
