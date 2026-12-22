import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Follower } from './follower';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function make() {
  const moves: string[] = [];
  const passing: number[] = [];
  const follower = new Follower<string>({
    onMove: (spot) => moves.push(spot.key),
    onUpdate: () => {},
    onPassing: (n) => passing.push(n),
  });
  const see = (key: string, sessionId = 'a', value = '') => follower.see({ key, sessionId, value });
  return { follower, moves, passing, see };
}

test('shows the first place at once and the next one after it settles', () => {
  const { moves, see } = make();
  see('one');
  expect(moves).toEqual(['one']);
  see('two');
  vi.advanceTimersByTime(399);
  expect(moves).toEqual(['one']);
  vi.advanceTimersByTime(1);
  expect(moves).toEqual(['one', 'two']);
});

test('skips places an agent only passes through', () => {
  const { moves, passing, see } = make();
  see('one');
  for (const key of ['two', 'three', 'four', 'five']) {
    see(key);
    vi.advanceTimersByTime(150);
  }
  vi.advanceTimersByTime(400);
  expect(moves).toEqual(['one', 'five']);
  expect(passing).toEqual([1, 2, 3, 0]);
});

test('typing in the new place does not start the wait again', () => {
  const { moves, see } = make();
  see('one');
  for (let i = 0; i < 20; i++) {
    see('two', 'a', String(i));
    vi.advanceTimersByTime(30);
  }
  expect(moves).toEqual(['one', 'two']);
});

test('going back to where it was cancels the move', () => {
  const { moves, passing, see } = make();
  see('one');
  see('two');
  vi.advanceTimersByTime(200);
  see('three');
  see('one');
  vi.advanceTimersByTime(2000);
  expect(moves).toEqual(['one']);
  expect(passing.at(-1)).toBe(0);
});

test('two agents typing at once do not pull the view back and forth', () => {
  const { moves, see } = make();
  see('one', 'a');
  for (let i = 0; i < 200; i++) {
    see('one', 'a', String(i));
    see('two', 'b', String(i));
    vi.advanceTimersByTime(30);
  }
  expect(moves).toEqual(['one', 'two']);
});

test('goes to an agent that is still working when the one on screen stops', () => {
  const { follower, moves, see } = make();
  see('two', 'b');
  see('one', 'a');
  vi.advanceTimersByTime(1400);
  expect(moves).toEqual(['two', 'one']);
  follower.idle('a');
  vi.advanceTimersByTime(400);
  expect(moves).toEqual(['two', 'one', 'two']);
});

test('holds still while the person works, then goes straight to where the agent is', () => {
  const { follower, moves, see } = make();
  see('one');
  follower.hold();
  see('two');
  vi.advanceTimersByTime(3000);
  expect(moves).toEqual(['one']);
  follower.release();
  expect(moves).toEqual(['one', 'two']);
});

test('follows one chosen agent and ignores the others', () => {
  const { follower, moves, see } = make();
  see('one', 'a');
  see('two', 'b');
  follower.choose('b');
  expect(moves).toEqual(['one', 'two']);
  see('three', 'a');
  vi.advanceTimersByTime(5000);
  expect(moves).toEqual(['one', 'two']);
});

test('still goes to the last place of an agent that finished right away, unless someone else works', () => {
  const alone = make();
  alone.see('one', 'a');
  alone.follower.idle('a');
  alone.see('two', 'b');
  alone.follower.idle('b');
  vi.advanceTimersByTime(400);
  expect(alone.moves).toEqual(['one', 'two']);

  const together = make();
  together.see('one', 'a');
  together.see('two', 'b');
  together.follower.idle('b');
  vi.advanceTimersByTime(3000);
  expect(together.moves).toEqual(['one']);
});

test('shows where an agent stopped to ask something, before it goes on to somebody else', () => {
  const { follower, moves, see } = make();
  see('two', 'b');
  see('one', 'a');
  vi.advanceTimersByTime(1400);
  see('command', 'a');
  follower.idle('a');
  vi.advanceTimersByTime(400);
  expect(moves).toEqual(['two', 'one', 'command']);
  vi.advanceTimersByTime(1400);
  expect(moves).toEqual(['two', 'one', 'command', 'two']);
});
