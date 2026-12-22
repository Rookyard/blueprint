// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AnimatePresence } from 'motion/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, SettingsPatch } from '../../../shared';
import { createMemoryApi, type MemoryApiOptions } from '../../../web/memory-api';
import { connectApi } from '../../api';
import { settleEverything } from '../../app/closing';
import { usePhase } from '../../app/phase';
import { startAgents } from '../../state/agents';
import { startProject } from '../../state/project';
import { settingsNow, startSettings } from '../../state/settings';
import { UiProvider } from '../../ui/UiProvider';
import { commandById } from '../../workspace/registry';
import { Setup } from './index';

let api: ApiClient;
const onDone = vi.fn();
const calm: SettingsPatch = { appearance: { motion: 'calm' } };

async function start(options: MemoryApiOptions = {}) {
  api = createMemoryApi({ ...options, settings: { ...calm, ...options.settings } });
  connectApi(api);
  await Promise.all([startSettings(), startProject(), startAgents()]);
  return show();
}
/** The same person opening the app again. */
const show = () =>
  render(
    <UiProvider>
      <AnimatePresence>
        <Setup onDone={onDone} />
      </AnimatePresence>
    </UiProvider>,
  );

const question = (name: RegExp) => screen.findByRole('heading', { name });
const field = () => screen.findByRole<HTMLInputElement>('textbox', { name: /What should we call you/ });
const holdsFocus = (element: Element) => waitFor(() => expect(document.activeElement).toBe(element));
const press = (name: string | RegExp) =>
  screen.findByRole('button', { name }).then((b) => userEvent.click(b));

beforeEach(() => onDone.mockClear());
afterEach(cleanup);

describe('the first run', () => {
  it('asks three things, saves each one, and is only done at the end', async () => {
    await start();
    await userEvent.type(await field(), '  Sam{Enter}');
    await holdsFocus(await question(/Step 2 of 3.*Pick your sky, Sam/));
    expect(settingsNow()).toMatchObject({ name: 'Sam', setupStep: 'look', setupDone: false });

    await press('Continue');
    await holdsFocus(await question(/Step 3 of 3.*Who's building with you/));
    expect(settingsNow()).toMatchObject({ setupStep: 'agent', setupDone: false });

    await press("I'll do this later");
    await holdsFocus(await question(/^You're all set, Sam$/));
    expect(await api.settings.get()).toMatchObject({ name: 'Sam', setupDone: true });
    await waitFor(() => expect(onDone).toHaveBeenCalled(), { timeout: 3000 });
  });

  it('lets someone skip everything', async () => {
    await start();
    await press('Skip');
    await question(/Pick your sky$/);
    await press('Continue');
    await press("I'll do this later");
    await question(/^You're all set$/);
    expect(await api.settings.get()).toMatchObject({ name: '', setupDone: true });
    expect(await api.agents.connected()).toEqual([]);
  });

  it('works with nothing but Enter', async () => {
    await start({ suggestedName: 'Sam' });
    await field();
    await userEvent.keyboard('{Enter}');
    await question(/Pick your sky, Sam/);
    await userEvent.keyboard('{Enter}');
    await question(/Who's building/);
    // The last question needs a real choice, so one Enter too many doesn't end it.
    await userEvent.keyboard('{Enter}');
    expect(settingsNow().setupDone).toBe(false);
  });

  it('goes back without losing anything', async () => {
    await start();
    await userEvent.type(await field(), 'Ólöf{Enter}');
    await question(/Pick your sky/);
    await userEvent.keyboard('{Escape}');
    expect((await field()).value).toBe('Ólöf');
    await holdsFocus(await field());
    await userEvent.type(await field(), ' Ýr');

    // The boxes go forward too, and keep what was just written.
    const steps = screen.getByRole('navigation', { name: 'Setup steps' });
    await userEvent.click(within(steps).getByRole('button', { name: /Agent/ }));
    await question(/Who's building/);
    expect(settingsNow().name).toBe('Ólöf Ýr');
    expect(within(steps).getByRole('button', { name: /Agent/ }).getAttribute('aria-current')).toBe('step');
    await userEvent.keyboard('{Escape}');
    await question(/Pick your sky, Ólöf Ýr/);
  });

  it('keeps what was typed when the name is skipped and then wanted after all', async () => {
    await start();
    await userEvent.type(await field(), 'Sam');
    await press('Skip');
    await question(/Pick your sky$/);
    await userEvent.keyboard('{Escape}');
    expect((await field()).value).toBe('Sam');
  });

  it('goes on from the same question after closing halfway', async () => {
    const first = await start();
    await userEvent.type(await field(), 'Sam{Enter}');
    await question(/Pick your sky/);
    await press('Continue');
    await question(/Who's building/);
    first.unmount();
    await startSettings();
    show();
    await holdsFocus(await question(/Step 3 of 3/));
    await userEvent.keyboard('{Escape}');
    await userEvent.keyboard('{Escape}');
    expect((await field()).value).toBe('Sam');
  });

  it('saves a half-written name when the window closes', async () => {
    await start();
    await userEvent.type(await field(), 'Sa');
    expect((await api.settings.get()).name).toBe('');
    await act(async () => expect(await settleEverything()).toBe(true));
    expect((await api.settings.get()).name).toBe('Sa');
  });

  it('connects the practice agent once and goes on', async () => {
    await start({ settings: { ...calm, setupStep: 'agent' } });
    await press(/practice agent/);
    await question(/You're all set/);
    expect((await api.agents.connected()).map((a) => a.kind)).toEqual(['practice']);
    expect(settingsNow().setupDone).toBe(true);
  });

  it('says so and stays when finishing could not be saved', async () => {
    await start({ settings: { ...calm, setupStep: 'agent' } });
    await question(/Who's building/);
    const update = vi.spyOn(api.settings, 'update').mockRejectedValue(new Error('The disk is full.'));
    await press("I'll do this later");
    await waitFor(() => expect(update).toHaveBeenCalled());
    await question(/Who's building/);
    update.mockRestore();
    await press("I'll do this later");
    await question(/You're all set/);
  });

  it('turns calm motion on from here', async () => {
    await start({ settings: { appearance: { motion: 'system' }, setupStep: 'look' } });
    await userEvent.click(await screen.findByRole('switch', { name: 'Calm motion' }));
    await waitFor(() => expect(settingsNow().appearance.motion).toBe('calm'));
    await userEvent.click(await screen.findByRole('switch', { name: 'Calm motion' }));
    await waitFor(() => expect(settingsNow().appearance.motion).toBe('system'));
  });
});

describe('with full motion', () => {
  it('lands on the last question asked for, however fast the keys come', async () => {
    await start({ settings: { appearance: { motion: 'full' }, setupStep: 'agent' } });
    await question(/Who's building/);
    await userEvent.keyboard('{Escape}{Escape}');
    expect(await field()).toBe(document.activeElement);
    expect(screen.queryByRole('heading', { name: /Pick your sky/ })).toBeNull();
  });
  it('goes home sooner when a key is pressed at the end', async () => {
    await start({ settings: { appearance: { motion: 'full' }, setupStep: 'agent' } });
    await press("I'll do this later");
    await question(/You're all set/);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce(), { timeout: 600 });
  });
});

describe('going through it again', () => {
  it('skips the name without forgetting the one there is', async () => {
    await start({ settings: { ...calm, name: 'Sam', setupDone: true } });
    await userEvent.type(await field(), 'antha');
    await press('Skip');
    await question(/Pick your sky, Sam$/);
    expect(settingsNow().name).toBe('Sam');
  });
  it('is a command, and Escape leaves without changing anything', async () => {
    await start({ settings: { ...calm, name: 'Sam', setupDone: true } });
    await commandById('setup.again')?.run();
    expect(usePhase.getState().phase).toBe('setup');
    expect((await field()).value).toBe('Sam');
    await userEvent.keyboard('{Escape}');
    expect(onDone).toHaveBeenCalledOnce();
    expect(settingsNow()).toMatchObject({ name: 'Sam', setupDone: true });
  });
});
