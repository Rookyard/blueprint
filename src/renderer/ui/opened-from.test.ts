// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { openedFrom, wireBetween } from './opened-from';

const at = (x: number, y: number, width: number, height: number) => new DOMRect(x, y, width, height);
const dialog = at(500, 200, 400, 300);

describe('the wire into a dialog', () => {
  it('leaves the side that faces it and arrives in the head', () => {
    expect(wireBetween(at(20, 600, 100, 30), dialog, 48)).toMatchObject({
      start: { x: 120, y: 615 },
      end: { x: 500, y: 224 },
      side: 'left',
    });
    expect(wireBetween(at(1200, 10, 100, 30), dialog, 48)).toMatchObject({
      start: { x: 1200, y: 25 },
      end: { x: 900, y: 224 },
      side: 'right',
    });
  });
  it('comes from above or below when there is no room beside it', () => {
    expect(wireBetween(at(470, 20, 100, 30), dialog, 48)).toMatchObject({ side: 'top', end: { y: 200 } });
    expect(wireBetween(at(600, 700, 100, 30), dialog, 48)).toMatchObject({ side: 'bottom', end: { y: 500 } });
    // Never into a cut corner.
    expect(wireBetween(at(440, 20, 60, 30), dialog, 48)?.end.x).toBeGreaterThanOrEqual(518);
  });
  it('is left out when the button is under the dialog or right beside it', () => {
    expect(wireBetween(at(600, 300, 100, 30), dialog, 48)).toBeNull();
    expect(wireBetween(at(480, 300, 15, 30), dialog, 48)).toBeNull();
  });
});

describe('what something was opened from', () => {
  beforeEach(() => {
    document.body.innerHTML =
      '<button id="a"><b>Go</b></button><p id="p">words</p><div role="menu"><i></i></div>';
    for (const one of document.querySelectorAll('*')) {
      one.getClientRects = () => [at(0, 0, 10, 10)] as unknown as DOMRectList;
    }
  });
  const press = (selector: string) =>
    document
      .querySelector(selector)
      ?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
  const id = () => openedFrom()?.element.id;

  it('is the button, also when a menu was in between', () => {
    press('#a b');
    expect(id()).toBe('a');
    press('[role="menu"] i');
    expect(id()).toBe('a');
  });
  it('is nothing for words, for a shortcut, or a while later', () => {
    press('#a');
    press('#p');
    expect(id()).toBeUndefined();
    press('#a');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true }));
    expect(id()).toBeUndefined();
    press('#a');
    expect(openedFrom(performance.now() + 5000)).toBeNull();
  });
  it('is nothing when the button is gone', () => {
    press('#a');
    document.querySelector('#a')?.remove();
    expect(id()).toBeUndefined();
  });
});
