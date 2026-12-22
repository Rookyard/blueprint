import { describe, expect, it } from 'vitest';
import { stayAtNewest } from './newest';

/** A box that scrolls like a real one: never further than its end. */
function scrollBox() {
  let top = 0;
  const box = {
    scrollHeight: 1000,
    clientHeight: 400,
    get scrollTop() {
      return top;
    },
    set scrollTop(to: number) {
      top = Math.max(0, Math.min(to, box.scrollHeight - box.clientHeight));
      newest.onScroll();
    },
  };
  const newest = stayAtNewest(() => box);
  newest.pin();
  return { box, newest };
}

describe('staying at the newest entry', () => {
  it('goes on when the writing box takes room, however much', () => {
    const { box, newest } = scrollBox();
    expect(box.scrollTop).toBe(600);
    box.clientHeight = 300;
    newest.pin();
    expect(box.scrollTop).toBe(700);
    box.scrollHeight = 1500;
    newest.pin();
    expect(box.scrollTop).toBe(1200);
  });
  it('ends with the smallest scroll up, and starts again at the end', () => {
    const { box, newest } = scrollBox();
    box.scrollTop = 590;
    box.scrollHeight = 1100;
    newest.pin();
    expect(box.scrollTop).toBe(590);
    box.scrollTop = 690;
    box.scrollHeight = 1200;
    newest.pin();
    expect(box.scrollTop).toBe(800);
  });
  it('ends with a small scroll up while an answer pours in, before its own scroll was heard of', () => {
    let top = 0;
    const box = {
      scrollHeight: 1000,
      clientHeight: 400,
      get scrollTop() {
        return top;
      },
      set scrollTop(to: number) {
        top = Math.min(to, box.scrollHeight - box.clientHeight);
      },
    };
    const newest = stayAtNewest(() => box);
    newest.pin();
    newest.onScroll();
    box.scrollHeight = 1050;
    newest.pin();
    box.scrollTop -= 12;
    newest.onScroll();
    newest.pin();
    expect(box.scrollTop).toBe(638);
  });
  it('comes back when the person says something', () => {
    const { box, newest } = scrollBox();
    box.scrollTop = 0;
    newest.stay();
    expect(box.scrollTop).toBe(600);
  });
});
