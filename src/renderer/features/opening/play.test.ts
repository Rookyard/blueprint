// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '../../../shared';
import { ink } from '../../field/dots';
import { type FakeScreen, fakeScreen } from '../../field/fake-screen';
import { useSettings } from '../../state/settings';
import { themes } from '../../styles/themes';
import { openingInks, play } from './play';
import { BEATS } from './score';
import { rememberOpening, shouldPlayOpening } from './when';

let screen: FakeScreen;
beforeEach(() => {
  screen = fakeScreen();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function start({ calm = false, name = 'Blueprint', theme = themes.day } = {}) {
  const { field, last } = screen.field(calm);
  field.setSky(theme.sky);
  field.hold();
  const stage = document.createElement('div');
  document.body.append(stage);
  const calls: string[] = [];
  const playing = play({
    stage,
    field,
    theme,
    name,
    calm,
    onSky: () => calls.push('sky'),
    onDone: () => calls.push('done'),
    onGone: () => calls.push('gone'),
  });
  // The type is ready, or the wait for it is over.
  await vi.advanceTimersByTimeAsync(1300);
  return { field, last, stage, calls, playing };
}

describe('the opening', () => {
  it('spells the name, hands over once, and cleans up after itself', async () => {
    const { field, stage, calls } = await start();
    field.step(BEATS.gather - 20);
    expect(stage.textContent).toBe('Blueprint');
    expect(calls).toEqual([]);
    field.step(BEATS.leave - BEATS.gather - 100);
    expect(calls).toEqual(['sky']);
    field.step(200);
    expect(calls).toEqual(['sky', 'done']);
    field.step(1000);
    expect(calls).toEqual(['sky', 'done', 'gone']);
    expect(stage.childElementCount).toBe(0);
  });
  it('lets the next room in when its word is on the way out, not before', async () => {
    const { field, stage, calls } = await start();
    const leaving = () => stage.querySelector<HTMLElement>('span')?.style.maskImage ?? '';
    field.step(BEATS.leave - 230);
    expect(leaving()).toBe('');
    field.step(130);
    expect(leaving()).not.toBe('');
    expect(calls).toEqual(['sky']);
    field.step(200);
    expect(calls).toEqual(['sky', 'done']);
  });
  it('starts and ends on the right inks, in every theme', async () => {
    for (const theme of Object.values(themes)) {
      const { field, last, stage } = await start({ theme });
      const paper = ink(openingInks(theme).paper);
      field.step(200);
      expect(last().every((dot) => dot === paper)).toBe(true);
      field.step(6000);
      expect(stage.childElementCount).toBe(0);
      expect(last()).toContain(ink(theme.sky.town));
      expect(last()).toContain(ink(theme.sky.sun));
    }
  });
  it('can be skipped at any moment, and still hands over exactly once', async () => {
    vi.stubGlobal('requestAnimationFrame', (run: (now: number) => void) => setTimeout(() => run(0), 16));
    for (const moment of [0, 90, 600, 1500, 1900, 2400, 2900, 3400, 3600]) {
      const { field, stage, calls, playing } = await start();
      if (moment) field.step(moment);
      playing.skip(moment % 200 ? { x: 40, y: 60 } : undefined);
      playing.skip();
      await vi.advanceTimersByTimeAsync(600);
      field.step(1000);
      expect(calls).toEqual(['sky', 'done', 'gone']);
      expect(stage.childElementCount).toBe(0);
    }
  });
  it('says nothing more once it is stopped, and leaves a finished sky behind', async () => {
    const { field, last, stage, calls, playing } = await start();
    field.step(900);
    playing.stop();
    field.step(4000);
    playing.skip();
    await vi.advanceTimersByTimeAsync(3000);
    expect(calls).toEqual([]);
    expect(stage.childElementCount).toBe(0);
    expect(last()).toContain(ink(themes.day.sky.town));
    expect(last()).toContain(ink(themes.day.sky.sun));
  });
  it('has a calm version that shows the finished picture, and can be skipped too', async () => {
    const animate = vi.fn();
    HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate'];
    const slow = await start({ calm: true });
    expect(slow.stage.textContent).toBe('Blueprint');
    expect(slow.calls[0]).toBe('sky');
    await vi.advanceTimersByTimeAsync(4000);
    expect(slow.calls).toEqual(['sky', 'done', 'gone']);
    const quick = await start({ calm: true });
    quick.playing.skip();
    await vi.advanceTimersByTimeAsync(400);
    expect(quick.calls).toEqual(['sky', 'done', 'gone']);
  });
});

describe('when it plays', () => {
  const choose = (opening: 'always' | 'once-a-day' | 'never') => {
    const settings = defaultSettings();
    useSettings.setState({ ...settings, appearance: { ...settings.appearance, opening } }, true);
  };
  const morning = new Date(2026, 11, 22, 8);
  const evening = new Date(2026, 11, 22, 23, 50);
  const tomorrow = new Date(2026, 11, 23, 0, 10);
  beforeEach(() => localStorage.clear());

  it('follows the setting', () => {
    choose('always');
    rememberOpening(morning);
    expect(shouldPlayOpening(evening)).toBe(true);
    choose('never');
    expect(shouldPlayOpening(tomorrow)).toBe(false);
  });
  it('plays once a day, by the local calendar, and only counts when it has played', () => {
    choose('once-a-day');
    expect(shouldPlayOpening(morning)).toBe(true);
    expect(shouldPlayOpening(morning)).toBe(true);
    rememberOpening(morning);
    expect(shouldPlayOpening(evening)).toBe(false);
    expect(shouldPlayOpening(tomorrow)).toBe(true);
  });
});
