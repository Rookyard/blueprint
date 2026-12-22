/** Plays a turn's edits again, letter by letter, with a scrubber. Never touches a file. */
import { Pause, Play, SkipBack, SkipForward, X } from '@phosphor-icons/react';
import { Slider } from 'radix-ui';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useMotion } from '../../app/motion';
import { useSettings } from '../../state/settings';
import { IconButton, Working } from '../../ui';
import { replay as setReplaying } from './engine';
import { lineRange, type Place } from './locate';
import { type Clip, frameAt, makeReplay, type Typed, textAt } from './replay';
import { Around, Code, Headline, type Pan, Slide } from './Stage';
import { placeOf } from './scenes';
import type { Turn } from './steps';
import css from './Watch.module.css';
import { count, sayNow, sentence } from './words';

const SPEEDS = [1, 2, 4] as const;
const clock = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function ReplayView({
  turn,
  color,
  visible,
  onStep,
}: {
  turn: Turn;
  color: string;
  visible: boolean;
  /** Tells the trail which edit is playing. */
  onStep?: (stepId: string) => void;
}) {
  const { calm } = useMotion();
  const liveTyping = useSettings((s) => s.watch.liveTyping);
  const typing = liveTyping && !calm;
  const film = useMemo(() => makeReplay(turn.steps), [turn]);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [places, setPlaces] = useState<Record<string, Place | null>>({});
  const last = useRef(0);

  useEffect(() => {
    let current = true;
    void Promise.all(film.clips.map(async (c) => [c.step.id, await placeOf(c.step)] as const)).then(
      (all) => current && setPlaces(Object.fromEntries(all)),
    );
    return () => {
      current = false;
    };
  }, [film]);

  useEffect(() => {
    if (!playing || !visible) return;
    last.current = performance.now();
    let frame = 0;
    let shown = 0;
    const step = (now: number) => {
      frame = requestAnimationFrame(step);
      // Thirty pictures a second is plenty for typing.
      if (now - shown < 32) return;
      shown = now;
      const passed = (now - last.current) * speed;
      last.current = now;
      setTime((t) => Math.min(film.length, t + passed));
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [playing, visible, speed, film]);
  useEffect(() => {
    if (time >= film.length) setPlaying(false);
  }, [time, film]);

  const frame = frameAt(film, time);
  const stepId = frame?.clip.step.id;
  useEffect(() => {
    if (stepId) onStep?.(stepId);
  }, [stepId, onStep]);
  if (!frame) return null;

  const { clip, index } = frame;
  const typed = textAt(clip, typing ? frame.progress : 1);
  const final = places[clip.step.id] ?? null;
  const place = final && placeWhile(clip, final, typed);
  const before = places[film.clips[index - 1]?.step.id ?? ''] ?? null;
  const pan: Pan = !before || !final || before.path !== final.path ? 'none' : 'down';

  const jump = (to: number) => {
    const target = film.clips[Math.max(0, Math.min(film.clips.length - 1, to))];
    if (target) setTime(target.start);
  };
  const toggle = () => {
    if (time >= film.length) setTime(0);
    setPlaying((p) => !p || time >= film.length);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) toggle();
    else if (e.key === 'Escape') setReplaying(null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const saying = sayNow({ ...clip.step, name: final?.name, isNew: final?.isNew });
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Space and Escape work anywhere inside the player
    <div className={css.replay} onKeyDown={onKeyDown}>
      <Headline saying={saying} place={final} color={color}>
        <IconButton icon={X} label="Stop the replay" onClick={() => setReplaying(null)} />
      </Headline>
      <div className={css.stage}>
        <Slide id={clip.step.id} pan={pan}>
          {place ? (
            <Code place={place} text={typed.text} marks={typed.marks} follow />
          ) : (
            <div className={css.waiting}>
              <Working kind="read" />
            </div>
          )}
        </Slide>
      </div>
      <Around place={final} text={typed.text} color={color} />
      <div className={css.player}>
        <Slider.Root
          className={css.scrub}
          value={[time]}
          min={0}
          max={film.length}
          step={100}
          onValueChange={([to = 0]) => {
            setPlaying(false);
            setTime(to);
          }}
        >
          <Slider.Track className={css.scrubTrack}>
            <Slider.Range className={css.scrubFill} style={{ background: color }} />
          </Slider.Track>
          {film.clips.slice(1).map((c) => (
            <span
              key={c.step.id}
              className={css.cut}
              style={{ left: `${(c.start / film.length) * 100}%` }}
              aria-hidden="true"
            />
          ))}
          <Slider.Thumb
            className={css.scrubThumb}
            style={{ borderColor: color }}
            aria-label="Place in the replay"
            aria-valuetext={`Edit ${index + 1} of ${film.clips.length}: ${sentence(saying)}`}
          />
        </Slider.Root>
        <div className={css.controls}>
          <IconButton icon={SkipBack} label="Previous edit" onClick={() => jump(index - 1)} />
          <IconButton
            icon={playing ? Pause : Play}
            label={playing ? 'Pause' : time >= film.length ? 'Play from the start' : 'Play'}
            onClick={toggle}
          />
          <IconButton
            icon={SkipForward}
            label="Next edit"
            onClick={() => (index + 1 < film.clips.length ? jump(index + 1) : setTime(film.length))}
          />
          <span className={css.reading}>
            {index + 1} of {count(film.clips.length, 'edit')}
          </span>
          <span className={css.clock}>
            {clock(time)} / {clock(film.length)}
          </span>
          <button
            type="button"
            className={css.speed}
            aria-label={`Speed: ${speed} times. Change it`}
            onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length] ?? 1)}
          >
            {speed}×
          </button>
        </div>
      </div>
    </div>
  );
}

/** The lines to show partway through: the function's own, or all the changes when there are several. */
function placeWhile(clip: Clip, final: Place, typed: Typed): Place {
  const all = textAt(clip, 1);
  const total = lineCount(all.text);
  const missing = total - lineCount(typed.text);
  let from = final.range.start.line;
  let to = final.range.end.line;
  for (const { range } of all.marks) {
    if (range.start.line < from) from = Math.max(1, range.start.line - 2);
    if (range.end.line > to + 1) to = Math.min(total, range.end.line + 2);
  }
  const end = Math.max(from, typed.line, to - missing);
  return { ...final, range: lineRange(from, Math.min(end, lineCount(typed.text))) };
}
const lineCount = (text: string) => text.split('\n').length;
