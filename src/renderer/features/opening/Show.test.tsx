// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { useLayoutEffect, useRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../shared';
import { connectApi } from '../../api';
import { type Field, FieldView } from '../../field';
import { ink } from '../../field/dots';
import { type FakeScreen, fakeScreen } from '../../field/fake-screen';
import { themes } from '../../styles/themes';
import { Show } from './Show';

let screen: FakeScreen;
beforeEach(() => {
  screen = fakeScreen();
  connectApi({ app: { setTitleBar: async () => {} } } as unknown as ApiClient);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const nothing = () => {};

// What a parent sees in its layout effect is what the browser is about to paint.

it('covers the finished sky before anyone sees it', () => {
  const { field, last } = screen.field();
  field.setSky(themes.day.sky);
  field.step(16);
  /** One flat ink, apart from the cursor. */
  const empty = () => last().filter((dot) => dot === ink('#0e1628')).length > last().length * 0.98;
  expect(empty()).toBe(false);
  let atFirstPaint = false;
  function Room() {
    useLayoutEffect(() => {
      atFirstPaint = empty();
    }, []);
    return <Show field={field} from="#0e1628" onDone={nothing} onGone={nothing} />;
  }
  render(<Room />);
  expect(atFirstPaint).toBe(true);
});

it('has the sky ready with the first picture of a room, not an empty window', () => {
  const pen = { putImageData: nothing } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never);
  let atFirstPaint: Field | null = null;
  function Room() {
    const made = useRef<Field>(null);
    useLayoutEffect(() => {
      atFirstPaint = made.current;
    }, []);
    return (
      <FieldView
        onReady={(field) => {
          made.current ??= field;
        }}
      />
    );
  }
  render(<Room />);
  expect(atFirstPaint).not.toBeNull();
});
