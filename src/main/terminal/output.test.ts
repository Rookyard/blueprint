import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Flow, Output } from './output';

describe('what a terminal keeps', () => {
  it('keeps everything while it is small', () => {
    const output = new Output(1000);
    output.add('one\r\n');
    output.add('two\r\n');
    expect(output.text()).toBe('one\r\ntwo\r\n');
  });

  it('never grows past its limit, and starts on a whole line', () => {
    const output = new Output(1000);
    for (let i = 0; i < 5000; i++) output.add(`\x1b[31mline ${i}\x1b[0m\r\n`);
    const text = output.text();
    expect(text.length).toBeLessThan(1300);
    // Every color code is whole, the first one too.
    expect(text.split('\r\n')[0]?.replaceAll('\x1b[', '^')).toMatch(/^\^0m\^31mline \d+\^0m$/);
    expect(text).toContain('line 4999');
  });

  it('survives one piece bigger than the limit', () => {
    const output = new Output(1000);
    output.add('x'.repeat(100_000));
    expect(output.text().length).toBeLessThan(1300);
  });
});

describe('holding a runaway program', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const make = () => {
    const sent: string[] = [];
    const held: boolean[] = [];
    const flow = new Flow(
      (text) => sent.push(text),
      (on) => held.push(on),
      { high: 100, low: 20, every: 8, patience: 1000 },
    );
    return { flow, sent, held };
  };

  it('joins small pieces into one message', () => {
    const { flow, sent } = make();
    for (const letter of 'hello') flow.push(letter);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(8);
    expect(sent).toEqual(['hello']);
  });

  it('holds the program until the window caught up', () => {
    const { flow, held } = make();
    flow.push('x'.repeat(150));
    vi.advanceTimersByTime(8);
    expect(held).toEqual([true]);
    flow.received(100);
    expect(held).toEqual([true]);
    flow.received(40);
    expect(held).toEqual([true, false]);
  });

  it('lets go by itself when the window never answers', () => {
    const { flow, held } = make();
    flow.push('x'.repeat(150));
    vi.advanceTimersByTime(8);
    vi.advanceTimersByTime(1100);
    expect(held).toEqual([true, false]);
  });
});
