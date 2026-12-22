// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings, type SettingsPatch } from '../../../shared';
import { createMemoryApi } from '../../../web/memory-api';
import { connectApi } from '../../api';
import { usePhase } from '../../app/phase';
import { settingsNow, startSettings, useSettings } from '../../state/settings';
import { ThemeProvider } from '../../styles/ThemeProvider';
import { Toasts } from '../../ui/Toasts';
import { UiProvider } from '../../ui/UiProvider';
import { allCommands, commandById, registerCommands, registerSettings } from '../../workspace/registry';
import './index';
import { openSettings, SettingsDialog, ThemePicker, zoomInterface } from './public';
import { Settings } from './Settings';
import { closeSettingsDialog } from './store';

class NoResize {
  observe() {}
  unobserve() {}
  disconnect() {}
}
async function start(patch: SettingsPatch = {}) {
  connectApi(createMemoryApi({ settings: { name: 'Sam', setupDone: true, ...patch } }));
  await startSettings();
}
const draw = (what: React.ReactNode) =>
  render(
    <ThemeProvider>
      <UiProvider>
        {what}
        <Toasts />
      </UiProvider>
    </ThemeProvider>,
  );
const openSection = (section?: string) => draw(<Settings request={{ section }} />);

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', NoResize);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  closeSettingsDialog();
  usePhase.setState({ phase: 'opening', from: null });
  useSettings.setState(defaultSettings(), true);
});

describe('settings', () => {
  it('starts setup or the opening from the first page, and gets out of their way', async () => {
    await start();
    const run = vi.fn();
    registerCommands({ id: 'setup.again', title: 'Go through setup again', group: 'Help', run });
    usePhase.setState({ phase: 'home' });
    draw(<SettingsDialog />);
    openSettings('you');
    await userEvent.click(await screen.findByRole('button', { name: 'Go through it again' }));
    expect(run).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('changes right away and saves without a button', async () => {
    await start();
    openSection('editor');
    const wrap = screen.getByRole('switch', { name: 'Wrap long lines' });
    expect(wrap.getAttribute('aria-checked')).toBe('false');
    await userEvent.click(wrap);
    await waitFor(() => expect(settingsNow().editor.wrap).toBe(true));
    expect(wrap.getAttribute('aria-checked')).toBe('true');
  });

  it('goes to a section from the list, and to the one that was asked for', async () => {
    await start();
    const { rerender } = openSection('files');
    expect(screen.getByRole('heading', { name: 'Files' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Watch' }));
    expect(screen.getByRole('switch', { name: 'Watch your agent build' })).toBeTruthy();
    rerender(
      <UiProvider>
        <Settings request={{ section: 'files' }} />
      </UiProvider>,
    );
    expect(screen.getByRole('heading', { name: 'Files' })).toBeTruthy();
  });

  it('searches every section, by what people call things too', async () => {
    await start();
    registerSettings({
      id: 'weather',
      title: 'Weather',
      order: 200,
      icon: () => null,
      keywords: 'rain umbrella',
      component: () => <p>Clouds</p>,
    } as never);
    openSection();
    const field = screen.getByRole('searchbox', { name: 'Search settings' });
    await userEvent.type(field, 'ligatures');
    expect(screen.getByText('Joined letters')).toBeTruthy();
    expect(screen.queryByText('Wrap long lines')).toBeNull();
    const heading = (name: string) => screen.queryByRole('heading', { name });
    expect(heading('Editor')).toBeTruthy();
    expect(heading('Terminal')).toBeNull();

    await userEvent.clear(field);
    await userEvent.type(field, 'umbrella');
    expect(screen.getByText('Clouds')).toBeTruthy();

    await userEvent.clear(field);
    await userEvent.type(field, 'zebra');
    expect(screen.getByText(/No setting fits/)).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    expect((field as HTMLInputElement).value).toBe('');
    expect(heading('You')).toBeTruthy();
  });

  it('puts a section back, and undoes that', async () => {
    await start({ editor: { fontSize: 20, wrap: true }, home: { greetings: false } });
    openSection('editor');
    await userEvent.click(screen.getByRole('button', { name: 'Reset editor' }));
    await waitFor(() => expect(settingsNow().editor).toEqual(defaultSettings().editor));
    expect(settingsNow().home.greetings).toBe(false);
    expect(screen.queryByRole('button', { name: 'Reset editor' })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(settingsNow().editor.fontSize).toBe(20));
    expect(settingsNow().editor.wrap).toBe(true);
  });

  it('keeps the name when the field is left', async () => {
    await start();
    openSection('you');
    const field = screen.getByRole('textbox', { name: 'Your name' });
    await userEvent.clear(field);
    await userEvent.type(field, 'Samira{Enter}');
    await waitFor(() => expect(settingsNow().name).toBe('Samira'));
  });

  it('zooms in steps and stops at the ends', async () => {
    await start();
    expect(await zoomInterface('in')).toBe(1.1);
    expect(await zoomInterface('in')).toBe(1.25);
    expect(await zoomInterface('in')).toBe(1.4);
    expect(await zoomInterface('in')).toBe(1.4);
    expect(await zoomInterface('reset')).toBe(1);
    expect(await zoomInterface('out')).toBe(0.9);
    expect(settingsNow().appearance.uiScale).toBe(0.9);
  });

  it('opens as a dialog on the home screen and closes with Escape', async () => {
    await start();
    usePhase.setState({ phase: 'home' });
    draw(<SettingsDialog />);
    openSettings('timeline');
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    expect(within(dialog).getByText(/Open a project to see/)).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('theme picker', () => {
  it('is a radio group with the time of day first and chosen', async () => {
    await start();
    draw(<ThemePicker />);
    const all = within(screen.getByRole('radiogroup', { name: 'Theme' })).getAllByRole('radio');
    expect(all).toHaveLength(9);
    expect(all[0]?.getAttribute('aria-checked')).toBe('true');
    expect(all[0]).toBe(screen.getByRole('radio', { name: 'Follow the time of day' }));
    expect(screen.getByRole('radio', { name: 'Night' })).toBeTruthy();
  });
  it('changes the theme of the whole window', async () => {
    await start();
    draw(<ThemePicker />);
    await userEvent.click(screen.getByRole('radio', { name: 'Cyanotype' }));
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('cyanotype'));
    expect(settingsNow().appearance.theme).toBe('cyanotype');
    expect(document.documentElement.style.getPropertyValue('--frame')).toBe('#0B3872');
  });
  it('moves with the arrow keys', async () => {
    await start({ appearance: { theme: 'day' } });
    draw(<ThemePicker />);
    screen.getByRole('radio', { name: 'Day' }).focus();
    await userEvent.keyboard('{ArrowRight>}');
    await waitFor(() => expect(settingsNow().appearance.theme).toBe('sunset'));
    await userEvent.keyboard('{/ArrowRight}');
  });
  it('shows a theme while the mouse rests on it, but not when the mouse was there already', async () => {
    await start({ appearance: { theme: 'day' } });
    draw(<ThemePicker />);
    const night = screen.getByRole('radio', { name: 'Night' });
    document.elementFromPoint = () => night;
    const move = (clientX: number) =>
      fireEvent.pointerMove(night, { clientX, clientY: 9, pointerType: 'mouse' });
    move(40);
    move(40);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(document.documentElement.dataset.theme).toBe('day');
    move(44);
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('night'));
    expect(settingsNow().appearance.theme).toBe('day');
    document.elementFromPoint = () => document.body;
    fireEvent.pointerOut(night, { relatedTarget: document.body, pointerType: 'mouse' });
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('day'));
  });
  it('has a command for the samples and one for each theme', async () => {
    await start();
    expect(commandById('settings.open')?.keys).toBe('Ctrl+,');
    await commandById('theme.night')?.run();
    expect(settingsNow().appearance.theme).toBe('night');
    draw(<SettingsDialog />);
    await commandById('theme.change')?.run();
    expect(await screen.findByRole('dialog', { name: 'Change theme' })).toBeTruthy();
  });
});

describe('keyboard', () => {
  beforeEach(() => {
    registerCommands(
      { id: 'test.save', title: 'Save this', group: 'Test', keys: 'Ctrl+S', run: () => {} },
      { id: 'test.close', title: 'Close that', group: 'Test', keys: 'Ctrl+W', run: () => {} },
    );
  });
  it('lists every command', async () => {
    await start();
    openSection('keyboard');
    for (const command of allCommands()) expect(screen.getByText(command.title)).toBeTruthy();
  });
  it('changes keys, warns about a clash and can take them over', async () => {
    await start();
    openSection('keyboard');
    await userEvent.click(screen.getByRole('button', { name: 'Change keys for Save this' }));
    const dialog = await screen.findByRole('dialog', { name: 'Keys for Save this' });
    expect(dialog.dataset.modal).toBe('question');
    await userEvent.keyboard('{Control>}w{/Control}');
    expect(within(dialog).getByText('Close that already uses these.')).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move them here' }));
    await waitFor(() => expect(settingsNow().keys).toEqual({ 'test.save': 'Ctrl+W', 'test.close': null }));
  });
  it('refuses keys that are needed for typing', async () => {
    await start();
    openSection('keyboard');
    await userEvent.click(screen.getByRole('button', { name: 'Change keys for Save this' }));
    await userEvent.keyboard('k');
    expect(await screen.findByText(/so you can still type/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Use these keys' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('shows clashes, turns keys off and puts one back without touching the others', async () => {
    await start({ keys: { 'test.save': 'Ctrl+W', other: 'Alt+O' } });
    openSection('keyboard');
    expect(screen.getByText('Same keys as Close that')).toBeTruthy();
    expect(screen.getByText('Same keys as Save this')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'No keys for Close that' }));
    await waitFor(() => expect(settingsNow().keys['test.close']).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Back to the usual keys for Save this' }));
    await waitFor(() => expect(settingsNow().keys).toEqual({ other: 'Alt+O', 'test.close': null }));
  });
});
