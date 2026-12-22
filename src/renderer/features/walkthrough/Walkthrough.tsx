/**
 * Shows how things work, in the real app with the person's own code. One note at a time, joined by a
 * wire to the thing it's about. Nothing is covered up or locked meanwhile.
 */
import { type CSSProperties, type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMotion } from '../../app/motion';
import { useGraph } from '../../state/graph';
import { useProject } from '../../state/project';
import { settingsNow } from '../../state/settings';
import { Button, Keys, Tooltip } from '../../ui';
import { keysAloud } from '../../ui/key-names';
import { focusFront } from '../../workspace/focus';
import { useKeysOf } from '../../workspace/keys';
import {
  type Box,
  bottom,
  costOf,
  grown,
  overlap,
  type Point,
  placeNote,
  right,
  roomIn,
  type Wanted,
  wireOn,
  wireTo,
} from './place';
import { boxOf, busyPlaces } from './places';
import { STOPS, type StopId, type Words } from './stops';
import {
  act,
  begin,
  finish,
  jump,
  keyboard,
  leave,
  look,
  next,
  noteTyping,
  step,
  turned,
  unfold,
  useTour,
} from './tour';
import css from './Walkthrough.module.css';

export function Walkthrough() {
  const at = useTour((s) => s.at);
  const count = useTour((s) => s.count);
  const folded = useTour((s) => s.folded);
  useStart();
  // Where the last wire ended, so the next one can go on from there.
  const end = useRef<Point | null>(null);
  if (!at) return null;
  return folded ? <Tag at={at} /> : <Note key={count} at={at} end={end} />;
}

/** The project stands, its code was read and nobody is in a dialog. */
const STANDS = 1100;
/** Someone who has been at it for this long has other things to do. The tag is enough for them. */
const LATE = 9000;
function useStart() {
  const project = useProject((s) => s.current?.id);
  useEffect(() => {
    if (!project) return;
    const since = performance.now();
    let touched = 0;
    const touch = () => {
      touched += 1;
    };
    addEventListener('pointerdown', touch, true);
    addEventListener('keydown', touch, true);
    const timer = setInterval(() => {
      const { state, step } = settingsNow().walkthrough;
      const here = performance.now() - since;
      if (useTour.getState().at || state === 'done') return over();
      if (here < STANDS || useGraph.getState().graph.status !== 'ready') return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      over();
      // Whoever hasn't touched anything yet has the keyboard nowhere in particular.
      keyboard.onNote = touched === 0;
      begin(step);
      if (here > LATE && touched > 3) useTour.setState({ folded: 'busy' });
    }, 200);
    const over = () => {
      clearInterval(timer);
      removeEventListener('pointerdown', touch, true);
      removeEventListener('keydown', touch, true);
    };
    return () => {
      over();
      // The screen of the project before may still be fading out while the next one is being shown.
      if (useProject.getState().current?.id !== project) leave();
    };
  }, [project]);
}

/** The interface scale can zoom the page. Places are written in zoomed pixels. */
const zoomOf = (element: Element) => (element as { currentCSSZoom?: number }).currentCSSZoom ?? 1;
const scaled = (box: Box, by: number): Box => ({
  left: box.left / by,
  top: box.top / by,
  width: box.width / by,
  height: box.height / by,
});
const same = (a: Box | null, b: Box | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5);
const isTyping = (target: EventTarget | null) =>
  target instanceof Element && target.closest('input, textarea, [contenteditable="true"]') !== null;

/** How long a thing has to stand still before a wire runs to it. */
const STILL = 130;
/** Something that never stops moving gets its note anyway. */
const PATIENCE = 1200;
const ROOM_AROUND = 5;
/**
 * What's around it may still be arriving when the note is placed, and an agent may ask something right
 * where it is. So it keeps looking, and moves when that uncovers a lot.
 */
const SETTLES = 900;
const WORTH_MOVING = 2600;

function Note({ at, end }: { at: StopId; end: React.RefObject<Point | null> }) {
  const story = useTour((s) => s.story);
  const [words, setWords] = useState<Words>(() => STOPS[at].words(story));
  const [place, setPlace] = useState<Point | null>(null);
  const [from] = useState(end.current);
  const note = useRef<HTMLElement>(null);
  const wires = useRef<SVGSVGElement>(null);
  const { calm } = useMotion();
  const isPlaced = place !== null;
  const latest = useRef({ words, place, story });
  latest.current = { words, place, story };
  /** What was on the screen when the note was last placed. */
  const placedFor = useRef<Box | null>(null);
  const onKeyDown = useKeyboard(note, isPlaced);

  useEffect(() => {
    let frame = 0;
    let looked = 0;
    let target: Box | null = null;
    let last: Box | null = null;
    let stillSince = performance.now();
    let size = '';
    let settled = false;
    let placedAt = 0;
    let checked = 0;
    const started = performance.now();
    const put = (zoom: number, again = false, worth = 0) => {
      const element = note.current;
      if (!element) return;
      const stage = document.querySelector('[data-part="stage"]');
      const bar = document.querySelector('[data-part="title"]');
      const wanted: Wanted = {
        target: target && scaled(target, zoom),
        size: { width: element.offsetWidth, height: element.offsetHeight },
        room: roomIn(innerWidth / zoom, innerHeight / zoom, bar ? boxOf(bar).height / zoom : 40),
        busy: busyPlaces(element).map((b) => scaled(b, zoom)),
        home: scaled(
          stage ? boxOf(stage) : { left: 0, top: 0, width: innerWidth, height: innerHeight },
          zoom,
        ),
      };
      const shown = placeNote(wanted);
      const { place: old } = latest.current;
      if (again && old && costOf(old, wanted) - costOf(shown, wanted) < worth) return;
      placedAt = performance.now();
      placedFor.current = target;
      latest.current.place = shown;
      setPlace(shown);
    };
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const element = note.current;
      if (!element) return;
      const zoom = zoomOf(element);
      const slow = now - looked > 140;
      target = STOPS[at].find(latest.current.story);
      if (slow) {
        looked = now;
        const say = STOPS[at].words(latest.current.story);
        if (say.title !== latest.current.words.title) turned();
        if (JSON.stringify(say) !== JSON.stringify(latest.current.words)) setWords(say);
        look(target !== null);
        // The next stop took over.
        if (useTour.getState().at !== at) return;
      }
      if (!same(target, last)) {
        last = target;
        stillSince = now;
      }
      const isStill = now - stillSince > STILL || now - started > PATIENCE;
      const { place: here } = latest.current;
      const dimensions = `${element.offsetWidth} ${element.offsetHeight} ${innerWidth} ${innerHeight}`;
      if (isStill) {
        const lies = here && target && overlap(grown(scaled(target, zoom), 12), sizeAt(here, element)) > 0;
        const far =
          target &&
          placedFor.current &&
          Math.hypot(target.left - placedFor.current.left, target.top - placedFor.current.top) > 180;
        const appeared = target !== null && placedFor.current === null;
        if (!here || lies || far || appeared || dimensions !== size) {
          size = dimensions;
          settled = false;
          put(zoom);
        } else if (now - checked > SETTLES && now - placedAt > SETTLES) {
          checked = now;
          // Never away from under the pointer.
          if (!element.matches(':hover')) put(zoom, true, settled ? 3 * WORTH_MOVING : WORTH_MOVING);
          settled = true;
        }
      }
      const placed = latest.current.place;
      const svg = wires.current;
      if (!svg) return;
      if (!placed || !target) {
        svg.dataset.on = 'false';
        return;
      }
      const thing = grown(scaled(target, zoom), ROOM_AROUND);
      const run = wireTo(sizeAt(placed, element), thing);
      end.current = run.to;
      svg.dataset.on = 'true';
      drawWire(svg, run.path, run.from, run.to, run.side, thing);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [at, end]);

  const stops = useTour((s) => s.stops);
  const number = stops.indexOf(at) + 1;
  const keys = useKeysOf(words.keys ?? '');
  return (
    <div className={css.layer} data-walkthrough={at}>
      <svg ref={wires} className={css.wires} data-on="false" aria-hidden="true">
        {from && place && !calm && note.current && (
          <path className={css.comes} pathLength={1} d={wireOn(from, sizeAt(place, note.current))} />
        )}
        <path data-wire="edge" className={css.edge} pathLength={1} />
        <path data-corners="edge" className={css.edge} />
        <path data-wire="line" className={css.line} pathLength={1} />
        <path data-corners="line" className={css.line} />
        <path data-plug="" className={css.plug} />
        <circle data-socket="" className={css.plug} r={3.5} />
      </svg>
      <section
        ref={note}
        className={css.note}
        style={{ transform: place ? `translate(${place.x}px, ${place.y}px)` : undefined } as CSSProperties}
        data-placed={isPlaced}
        data-part="walkthrough"
        aria-label={`Show me around, ${number} of ${stops.length}`}
        aria-describedby="walkthrough-text"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <header className={css.head}>
          <h2 id="walkthrough-title" className="voice">
            <Said text={words.title} />
          </h2>
          <Tooltip text="Stop here. You can come back to it." keys="Escape">
            <button
              type="button"
              className={css.skip}
              onClick={() => leaveNote(note.current, () => finish(true))}
            >
              Skip
            </button>
          </Tooltip>
        </header>
        <p id="walkthrough-text" className={css.text}>
          <Said text={words.text} />
          {keys && (
            <span className={css.keys}>
              {' '}
              <Keys keys={keys} />
            </span>
          )}
        </p>
        <footer className={css.foot}>
          <Stops at={at} stops={stops} />
          <span className={css.ways}>
            {words.pass && (
              <Button look="quiet" onClick={() => next()}>
                {words.pass}
              </Button>
            )}
            {words.act && (
              <Button
                look="primary"
                data-first-focus
                aria-describedby="walkthrough-title walkthrough-text"
                onClick={() => act()}
              >
                <span className={css.does}>{words.act.label}</span>
              </Button>
            )}
          </span>
        </footer>
      </section>
      <Aloud words={words} note={note} />
    </div>
  );
}
const sizeAt = (place: Point, element: HTMLElement): Box => ({
  left: place.x,
  top: place.y,
  width: element.offsetWidth,
  height: element.offsetHeight,
});

/** Written straight into the picture: it follows the thing on every frame, also while it's dragged. */
function drawWire(
  svg: SVGSVGElement,
  path: string,
  from: Point,
  to: Point,
  side: 'left' | 'right' | 'top' | 'bottom',
  thing: Box,
) {
  const set = (selector: string, name: string, value: string) => {
    for (const part of svg.querySelectorAll(selector)) part.setAttribute(name, value);
  };
  set('[data-wire]', 'd', path);
  set('[data-corners]', 'd', corners(thing));
  set('[data-socket]', 'cx', String(from.x));
  set('[data-socket]', 'cy', String(from.y));
  const [x, y] = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }[side] as [number, number];
  const back = { x: to.x + x * 8, y: to.y + y * 8 };
  const across = { x: y * 5, y: x * 5 };
  set(
    '[data-plug]',
    'd',
    `M${to.x} ${to.y}L${back.x + across.x} ${back.y + across.y}L${back.x - across.x} ${back.y - across.y}Z`,
  );
}
/** Four corners, like the ones that say where to cut a drawing. */
function corners(box: Box): string {
  const arm = Math.min(12, box.width / 3, box.height / 2.4);
  const [l, t, r, b] = [box.left, box.top, right(box), bottom(box)];
  return [
    `M${l} ${t + arm}V${t}H${l + arm}`,
    `M${r - arm} ${t}H${r}V${t + arm}`,
    `M${r} ${b - arm}V${b}H${r - arm}`,
    `M${l + arm} ${b}H${l}V${b - arm}`,
  ].join('');
}

/** Words with names in them. */
function Said({ text }: { text: string }) {
  return text.split('`').map((part, index) =>
    index % 2 === 1 ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one sentence never move
      <code key={index}>{part}</code>
    ) : (
      part
    ),
  );
}

/** The stops as sockets on a wire. The way so far is drawn in. */
function Stops({ at, stops }: { at: StopId; stops: StopId[] }) {
  const now = stops.indexOf(at);
  return (
    <ol className={css.stops} aria-label="Stops">
      {stops.map((id, index) => (
        <li key={id} data-state={index < now ? 'past' : index === now ? 'now' : 'ahead'}>
          <Tooltip text={STOPS[id].name}>
            <button
              type="button"
              tabIndex={-1}
              aria-label={`${index + 1}. ${STOPS[id].name}`}
              aria-current={index === now ? 'step' : undefined}
              onClick={() => jump(id)}
            >
              <i />
            </button>
          </Tooltip>
        </li>
      ))}
    </ol>
  );
}

/** Tells a screen reader about a new note, unless the keyboard is on it, which reads it anyway. */
function Aloud({ words, note }: { words: Words; note: React.RefObject<HTMLElement | null> }) {
  const [says, setSays] = useState('');
  const keys = useKeysOf('side.next');
  const way = keys ? ` ${keysAloud(keys)} goes to it.` : '';
  const text = `${words.title}. ${words.text}${way}`.replaceAll('`', '');
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!note.current?.contains(document.activeElement)) setSays(text);
    }, 250);
    return () => clearTimeout(timer);
  }, [text, note]);
  return (
    <p className="visually-hidden" role="status">
      {says}
    </p>
  );
}

/** What's left while the person does something else. */
function Tag({ at }: { at: StopId }) {
  const stops = useTour((s) => s.stops);
  const story = useTour((s) => s.story);
  const waits = STOPS[at].waits?.(story);
  const [place, setPlace] = useState<Box | null>(null);
  const tag = useRef<HTMLDivElement>(null);
  // The note that had the keyboard is gone, so it goes on with the work.
  useEffect(() => {
    if (keyboard.onNote && document.activeElement === document.body) focusFront();
    keyboard.onNote = false;
  }, []);
  useEffect(() => {
    const check = () => {
      const stage = document.querySelector('[data-part="stage"]');
      const zoom = tag.current ? zoomOf(tag.current) : 1;
      const box = stage && scaled(boxOf(stage), zoom);
      setPlace((old) => (same(old, box) ? old : box));
      look(STOPS[at].find(useTour.getState().story) !== null);
    };
    check();
    const timer = setInterval(check, 300);
    return () => clearInterval(timer);
  }, [at]);
  // In a narrow stage it goes above what the drawing keeps along its lower edge.
  const lift = place && place.width < 620 ? 86 : 42;
  const style = place
    ? { left: place.left + place.width / 2, top: bottom(place) - lift }
    : { display: 'none' };
  return (
    <div className={css.layer} data-walkthrough={at} data-folded="">
      <div ref={tag} className={css.tag} style={style} data-part="walkthrough">
        <button
          type="button"
          data-first-focus
          onClick={() => {
            // The note takes over from its tag.
            keyboard.onNote = true;
            unfold();
          }}
        >
          <span className={css.little} aria-hidden="true">
            <i />
            <i />
          </span>
          {waits ?? 'Show me around'}
          <small>
            {stops.indexOf(at) + 1} of {stops.length}
          </small>
        </button>
        <Tooltip text="Stop here. You can come back to it." side="top">
          <button
            type="button"
            className={css.skip}
            onClick={() => leaveNote(tag.current, () => finish(true))}
          >
            Skip
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

/** The keyboard was here, so it goes back to the work and not to nowhere. */
function leaveNote(from: Element | null, run: () => void) {
  const had = from?.contains(document.activeElement);
  run();
  if (had) focusFront();
}

function useKeyboard(note: React.RefObject<HTMLElement | null>, isPlaced: boolean) {
  useLayoutEffect(() => {
    // Until it has its place it's hidden, and what's hidden can't have the keyboard.
    if (!isPlaced) return;
    const take = () => {
      const element = note.current;
      const now = document.activeElement;
      if (element?.contains(now)) return;
      // Pressing or typing anywhere else has already taken it off the note.
      if (now && now !== document.body && !keyboard.onNote) return;
      const wanted = element?.querySelector<HTMLElement>('[data-first-focus]') ?? element;
      // Drawn where it belongs first, or the page would scroll.
      wanted?.focus({ preventScroll: true });
    };
    take();
    // A view that opened for this stop takes the keyboard when it's ready, which can be after the note.
    const timer = setTimeout(take, 450);
    // Whoever does something meanwhile decides for themselves where the keyboard goes.
    const stop = () => clearTimeout(timer);
    addEventListener('pointerdown', stop, true);
    addEventListener('keydown', stop, true);
    return () => {
      stop();
      removeEventListener('pointerdown', stop, true);
      removeEventListener('keydown', stop, true);
    };
  }, [note, isPlaced]);
  useEffect(() => {
    const moved = (e: FocusEvent) => {
      if (note.current?.contains(e.target as Node)) keyboard.onNote = true;
    };
    const pressed = (e: PointerEvent) => {
      if (!note.current?.contains(e.target as Node)) keyboard.onNote = false;
    };
    const typed = (e: globalThis.KeyboardEvent) => {
      if (note.current?.contains(e.target as Node)) return;
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && isTyping(e.target)) {
        keyboard.onNote = false;
        noteTyping();
      }
      // The drawing keeps Escape for itself, also where there's nothing further out.
      const { target } = e;
      const onWhole =
        target instanceof Element &&
        target.closest('[role="application"]') &&
        target.closest('[data-view]')?.querySelector('[data-place="project"]');
      if (e.key === 'Escape' && onWhole && isFree()) finish(true);
    };
    const escaped = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !isFree()) return;
      if (isTyping(e.target) && !(e.target as Element).closest('.cm-editor')) return;
      finish(true);
    };
    addEventListener('focusin', moved);
    addEventListener('pointerdown', pressed, true);
    addEventListener('keydown', typed, true);
    addEventListener('keydown', escaped);
    return () => {
      removeEventListener('focusin', moved);
      removeEventListener('pointerdown', pressed, true);
      removeEventListener('keydown', typed, true);
      removeEventListener('keydown', escaped);
    };
  }, [note]);
  return (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // A card or a menu closes first.
    if (e.key === 'Escape' && !isFree()) return;
    const run = {
      ArrowRight: () => step(1),
      ArrowLeft: () => step(-1),
      Escape: () => leaveNote(note.current, () => finish(true)),
      Enter: e.target === e.currentTarget ? act : undefined,
    }[e.key];
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    keyboard.onNote = true;
    run();
  };
}
/** Nothing else is open that Escape would close first. */
const isFree = () =>
  !document.querySelector(
    '[role="dialog"], [role="alertdialog"], [role="menu"], [data-about-card], [data-about-shown], [data-part="right"][data-floats="true"]:not([hidden])',
  );
