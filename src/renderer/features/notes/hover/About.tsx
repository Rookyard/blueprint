import { Slot } from 'radix-ui';
import { type ReactElement, useEffect, useMemo, useRef } from 'react';
import { settingsNow } from '../../../state/settings';
import '../layer';
import {
  type AboutTarget,
  forget,
  noteFocus,
  openByKeyboard,
  pointerEnter,
  pointerLeave,
  pointerPress,
  registerAnchor,
} from './controller';
import type { Side } from './place';

export const ABOUT_COMMAND = 'notes.about';
/** The same keys Windows uses for "what is this": Alt+Enter on a file shows its properties. */
export const ABOUT_KEYS = 'Alt+Enter';

export interface AboutProps {
  /** A box in the blueprint, or a whole file. */
  target: AboutTarget;
  /** One element that passes on its handlers: a plain tag, or a component that spreads its props. */
  children: ReactElement;
  side?: Side;
  /** False leaves the notes out of the card, for places that already show them. */
  notes?: boolean;
  /** Waits longer before it opens, where the thing already says the main points. */
  patient?: boolean;
}
export const targetId = (target: AboutTarget): string =>
  'symbolId' in target ? target.symbolId : target.path;

export function About({ target, children, side, notes, patient }: AboutProps) {
  const latest = useRef({ target, side, notes, patient });
  const element = useRef<Element | null>(null);
  const id = targetId(target);
  useEffect(() => {
    latest.current = { target, side, notes, patient };
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: a card about something else has to close
  useEffect(
    () => () => {
      if (element.current) forget(element.current);
    },
    [id],
  );
  const handlers = useMemo(() => {
    const anchor = (event: { currentTarget: Element }) => ({
      element: event.currentTarget,
      ...latest.current,
    });
    return {
      'data-about': '',
      ref: (node: HTMLElement | null) => {
        element.current = node ?? element.current;
        if (node) registerAnchor(node, () => ({ element: node, ...latest.current }));
      },
      onPointerEnter: (e: React.PointerEvent) => pointerEnter(anchor(e), e),
      onPointerLeave: (e: React.PointerEvent) => pointerLeave(e.currentTarget, e),
      onPointerDown: pointerPress,
      onFocus: (e: React.FocusEvent) => noteFocus(anchor(e), e.nativeEvent),
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.defaultPrevented || !isAboutKey(e)) return;
        e.preventDefault();
        e.stopPropagation();
        openByKeyboard(anchor(e));
      },
    };
  }, []);
  return <Slot.Root {...handlers}>{children}</Slot.Root>;
}

function isAboutKey(e: React.KeyboardEvent): boolean {
  const changed = settingsNow().keys[ABOUT_COMMAND];
  const keys = changed === undefined ? ABOUT_KEYS : changed;
  if (!keys) return false;
  const parts = keys.toLowerCase().split('+');
  return (
    e.key.toLowerCase() === parts.at(-1) &&
    e.altKey === parts.includes('alt') &&
    e.shiftKey === parts.includes('shift') &&
    (e.ctrlKey || e.metaKey) === parts.includes('ctrl')
  );
}
