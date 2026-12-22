// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SettingsPatch, TitleBarColors } from '../../shared';
import { createMemoryApi } from '../../web/memory-api';
import { connectApi } from '../api';
import { usePhase } from '../app/phase';
import { changeSettings, startSettings } from '../state/settings';
import { ThemeProvider, tryTheme, useTheme } from './ThemeProvider';
import { themes } from './themes';

const root = document.documentElement;
const bars: TitleBarColors[] = [];

function Seen() {
  const { theme, auto } = useTheme();
  // What a component reads from the page has to match what it gets from React.
  const painted = root.style.getPropertyValue('--frame') === theme.colors.frame;
  return (
    <p>
      {theme.id} {auto ? 'auto' : 'chosen'} {painted ? 'painted' : 'LATE'}
    </p>
  );
}
async function start(time: string, appearance: SettingsPatch['appearance'] = {}) {
  vi.setSystemTime(new Date(`2026-12-22T${time}`));
  const api = createMemoryApi({ settings: { appearance: { motion: 'full', ...appearance } } });
  api.app.setTitleBar = async (colors) => void bars.push(colors);
  connectApi(api);
  await startSettings();
  render(
    <ThemeProvider>
      <Seen />
    </ThemeProvider>,
  );
}
/** Twice, because React only answers when `act` is over, and that can start a new timer. */
const wait = async (ms: number) => {
  await act(() => vi.advanceTimersByTimeAsync(ms));
  await act(() => vi.advanceTimersByTimeAsync(1));
};

beforeEach(() => {
  vi.useFakeTimers();
  bars.length = 0;
});
afterEach(() => {
  cleanup();
  tryTheme(null);
  usePhase.setState({ phase: 'opening', from: null });
  vi.useRealTimers();
});

describe('theme', () => {
  it('has the right colors on the very first picture', async () => {
    await start('12:00:00');
    expect(screen.getByText('day auto painted')).toBeTruthy();
    expect(root.style.colorScheme).toBe('light');
  });
  it('moves on by itself when the clock does', async () => {
    await start('08:59:50');
    expect(root.dataset.theme).toBe('sunrise');
    await wait(9000);
    expect(root.dataset.theme).toBe('sunrise');
    await wait(1500);
    expect(screen.getByText('day auto painted')).toBeTruthy();
  });
  it('lets someone finish typing first', async () => {
    await start('20:29:58');
    await wait(1900);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    await wait(1000);
    expect(root.dataset.theme).toBe('sunset');
    await wait(2000);
    expect(root.dataset.theme).toBe('night');
  });
  it('moves on too when the clock was set back since the last key', async () => {
    vi.setSystemTime(new Date('2026-12-22T21:00:00'));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    await start('08:59:58');
    await wait(3000);
    expect(root.dataset.theme).toBe('day');
  });
  it('changes at once when the person chooses, and stays when the clock moves', async () => {
    await start('08:59:50');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await act(() => changeSettings({ appearance: { theme: 'carbon' } }));
    await wait(1);
    expect(screen.getByText('carbon chosen painted')).toBeTruthy();
    await wait(60_000);
    expect(root.dataset.theme).toBe('carbon');
  });
  it('shows a theme that is only being tried, and goes back', async () => {
    await start('12:00:00');
    act(() => tryTheme('vellum'));
    await wait(1);
    expect(root.dataset.theme).toBe('vellum');
    act(() => tryTheme(null));
    await wait(1);
    expect(root.dataset.theme).toBe('day');
  });
  it('colors the native buttons like the sky outside and like the frame inside', async () => {
    await start('12:00:00');
    await wait(400);
    expect(bars).toEqual([]);
    act(() => usePhase.setState({ phase: 'home' }));
    await wait(400);
    const { sky, colors } = themes.day;
    expect(bars.at(-1)).toEqual({ background: sky.bands[0], symbols: colors.frameInk });
    act(() => usePhase.setState({ phase: 'workspace' }));
    await wait(400);
    expect(bars.at(-1)).toEqual({ background: colors.frame, symbols: colors.frameInk });
    // It walks there in steps instead of jumping.
    expect(bars.length).toBeGreaterThan(4);
  });
  it('uses the colors of a Windows contrast theme when there is one', async () => {
    const real = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: /forced-colors|color-scheme: dark/.test(query),
      addEventListener() {},
      removeEventListener() {},
    })) as never;
    await start('12:00:00');
    expect(root.dataset.theme).toBe('contrast');
    expect(root.style.getPropertyValue('--panel')).toBe('Canvas');
    expect(root.style.getPropertyValue('--accent')).toBe('Highlight');
    window.matchMedia = real;
  });
});
