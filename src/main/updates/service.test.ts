import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Emitter } from '../../core/emitter';
import { MemoryFolder } from '../../core/platform/memory';
import { defaultSettings, type Settings, type UpdateState } from '../../shared';
import { createUpdatesService, TIMES, type UpdatesDesktop } from './service';
import type { NewVersion, Updater } from './updater';
import type { Way } from './way';

vi.mock('electron', () => ({ app: {}, autoUpdater: {} }));

const NEW: NewVersion = { version: '1.1.0', notes: '- A clock', size: 100 };

/** A computer with version 1.0.0 on it, and a maker who may have something newer. */
function computer(options: { way?: Way; mode?: Settings['updates']['mode']; data?: MemoryFolder } = {}) {
  const data = options.data ?? new MemoryFolder();
  let settings = defaultSettings();
  settings.updates.mode = options.mode ?? 'auto';
  const emitter = new Emitter();
  const seen: UpdateState[] = [];
  emitter.on('updates:changed', (state) => seen.push(state));
  let bye = () => {};
  const maker = {
    has: NEW as NewVersion | null,
    look: vi.fn(async () => maker.has),
    get: vi.fn(async (part: (part: number) => void, _stop: AbortSignal) => part(0.5)),
    install: vi.fn<Updater['install']>(),
  };
  const desktop = {
    version: '1.0.0',
    way: async () => options.way ?? ('itself' as Way),
    updater: vi.fn(async (): Promise<Updater> => maker),
    quit: vi.fn(() => bye()),
    onQuit: (run: () => void) => {
      bye = run;
    },
    now: () => Date.now(),
  } satisfies UpdatesDesktop;
  const parts = {
    emitter,
    data,
    settings: () => settings,
    close: vi.fn(async () => true),
    leave: vi.fn(async () => {}),
    root: () => 'C:\\code\\kettle',
  };
  const start = (version = desktop.version) => {
    const updates = createUpdatesService(parts, { ...desktop, version });
    updates.begin();
    return updates;
  };
  const setMode = (mode: Settings['updates']['mode']) => {
    settings = { ...settings, updates: { mode } };
    emitter.emit('settings:changed', settings);
  };
  return { data, seen, maker, desktop, parts, start, setMode, close: () => bye() };
}
const kinds = (seen: UpdateState[]) => seen.map((s) => s.kind);
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => void vi.useFakeTimers({ now: new Date('2026-12-22T09:00:00Z') }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('looking by itself', () => {
  it('waits a little after the start, gets the new version, and puts it in when the app closes', async () => {
    const { start, maker, seen, close } = computer();
    const updates = start();
    await pass(TIMES.first - 1000);
    expect(maker.look).not.toHaveBeenCalled();
    await pass(1000);
    expect(kinds(seen)).toEqual(['looking', 'looking', 'found', 'getting', 'getting', 'ready']);
    expect(await updates.state()).toEqual({ kind: 'ready', version: '1.1.0', notes: '- A clock' });
    expect(maker.install).not.toHaveBeenCalled();
    close();
    // Someone who closes the app doesn't want it back a minute later.
    expect(maker.install.mock.calls).toEqual([[false]]);
  });

  it('looks again every few hours, also when the computer slept in between', async () => {
    const { start, maker } = computer();
    maker.has = null;
    start();
    await pass(TIMES.first);
    expect(maker.look).toHaveBeenCalledTimes(1);
    await pass(TIMES.between - TIMES.beat);
    expect(maker.look).toHaveBeenCalledTimes(1);
    // The lid was closed: the clock went on, the timers didn't.
    vi.setSystemTime(Date.now() + 10 * TIMES.between);
    await pass(TIMES.beat);
    expect(maker.look).toHaveBeenCalledTimes(2);
  });

  it('stops looking once a new version waits to go in', async () => {
    const { start, maker } = computer();
    const updates = start();
    await pass(TIMES.first);
    await pass(3 * TIMES.between);
    await updates.look();
    expect(maker.look).toHaveBeenCalledTimes(1);
    expect((await updates.state()).kind).toBe('ready');
  });

  it('only says so when that is the setting', async () => {
    const { start, maker, close } = computer({ mode: 'tell' });
    const updates = start();
    await pass(TIMES.first);
    const page = expect.stringMatching(/\/releases\/tag\/v1\.1\.0$/);
    expect(await updates.state()).toEqual({ ...NEW, kind: 'found', page });
    expect(maker.get).not.toHaveBeenCalled();
    close();
    expect(maker.install).not.toHaveBeenCalled();
    await updates.get();
    expect((await updates.state()).kind).toBe('ready');
  });

  it('leaves the getting to the person where it cannot replace itself', async () => {
    const { start, maker } = computer({ way: 'by-hand' });
    const updates = start();
    await pass(TIMES.first);
    expect(await updates.state()).toMatchObject({ kind: 'by-hand', version: '1.1.0' });
    await updates.get();
    expect(maker.get).not.toHaveBeenCalled();
  });
});

describe('switched off', () => {
  it('asks the network for nothing, for as long as it runs', async () => {
    const { start, desktop } = computer({ mode: 'off' });
    const updates = start();
    await pass(10 * TIMES.between);
    expect((await updates.state()).kind).toBe('off');
    // The part that knows how to reach the network isn't even loaded.
    expect(desktop.updater).not.toHaveBeenCalled();
  });

  it('looks when the person presses the button, and only then', async () => {
    const { start, maker } = computer({ mode: 'off' });
    const updates = start();
    await pass(0);
    expect((await updates.look()).kind).toBe('found');
    await pass(10 * TIMES.between);
    expect(maker.look).toHaveBeenCalledTimes(1);
    expect(maker.get).not.toHaveBeenCalled();
  });

  it('stops a download that is on its way, and starts again when it is switched on', async () => {
    const { start, maker, setMode, close } = computer();
    const updates = start();
    maker.get.mockImplementationOnce(
      (_part, stop) =>
        new Promise((_resolve, reject) => stop.addEventListener('abort', () => reject(new Error('stopped')))),
    );
    await pass(TIMES.first);
    expect((await updates.state()).kind).toBe('getting');
    setMode('off');
    await pass(0);
    expect((await updates.state()).kind).toBe('off');
    close();
    expect(maker.install).not.toHaveBeenCalled();
    setMode('auto');
    await pass(0);
    expect((await updates.state()).kind).toBe('ready');
  });

  it('forgets an answer that comes in after it was switched off', async () => {
    const { start, maker, setMode } = computer();
    let answer = (_: NewVersion | null) => {};
    maker.look.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const updates = start();
    await pass(TIMES.first);
    setMode('off');
    answer(NEW);
    await pass(0);
    expect((await updates.state()).kind).toBe('off');
    expect(maker.get).not.toHaveBeenCalled();
  });
});

describe('when it does not work', () => {
  it('stays quiet without internet or without a version, and tries again soon', async () => {
    const { start, maker } = computer();
    maker.look.mockRejectedValueOnce(new Error('net::ERR_INTERNET_DISCONNECTED'));
    const updates = start();
    await pass(TIMES.first);
    expect(await updates.state()).toMatchObject({ kind: 'failed', quiet: true });
    await pass(TIMES.again + TIMES.beat);
    expect((await updates.state()).kind).toBe('ready');
  });

  it('says so when a download fails here, and does not try all day', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { start, maker } = computer();
    maker.get.mockRejectedValue(Object.assign(new Error('write'), { code: 'ENOSPC' }));
    const updates = start();
    await pass(TIMES.first);
    expect(await updates.state()).toMatchObject({
      kind: 'failed',
      quiet: false,
      why: expect.stringMatching(/room on the disk/),
    });
    await pass(TIMES.between - TIMES.beat);
    expect(maker.get).toHaveBeenCalledTimes(1);
    await pass(2 * TIMES.beat);
    expect(maker.get).toHaveBeenCalledTimes(2);
  });

  it('answers a second look with the first one, also while downloading', async () => {
    const { start, maker } = computer();
    let done = () => {};
    maker.get.mockImplementationOnce(() => new Promise((resolve) => (done = resolve)));
    const updates = start();
    await pass(0);
    await Promise.all([updates.look(), updates.look()]);
    await pass(0);
    expect((await updates.look()).kind).toBe('getting');
    expect(maker.look).toHaveBeenCalledTimes(1);
    done();
    await pass(0);
    expect((await updates.state()).kind).toBe('ready');
  });

  it('does nothing at all in a build from source', async () => {
    const { start, desktop } = computer({ way: 'not-here' });
    const updates = start();
    await pass(TIMES.between);
    expect(await updates.look()).toEqual({ kind: 'not-here' });
    expect(desktop.updater).not.toHaveBeenCalled();
  });
});

describe('restarting', () => {
  it('asks like closing does, ends everything, and comes back with the same project', async () => {
    const { start, parts, maker, desktop } = computer();
    const updates = start();
    await pass(TIMES.first);
    await updates.restart();
    expect(parts.leave).toHaveBeenCalledOnce();
    expect(desktop.quit).toHaveBeenCalledOnce();
    expect(maker.install.mock.calls).toEqual([[true]]);

    const next = start('1.1.0');
    expect(await next.comeBack()).toBe('C:\\code\\kettle');
    // Only this once.
    expect(await start('1.1.0').comeBack()).toBeNull();
  });

  it('stays when the person stays, and an ordinary close later is an ordinary close', async () => {
    const { start, parts, maker, desktop, close } = computer();
    const updates = start();
    await pass(TIMES.first);
    parts.close.mockResolvedValueOnce(false);
    await updates.restart();
    expect(parts.leave).not.toHaveBeenCalled();
    expect(desktop.quit).not.toHaveBeenCalled();
    close();
    expect(maker.install.mock.calls).toEqual([[false]]);
    expect(await start('1.1.0').comeBack()).toBeNull();
  });

  it('does not open an old project the next morning, when the restart never came', async () => {
    const { start } = computer();
    const updates = start();
    await pass(TIMES.first);
    await updates.restart();
    await pass(TIMES.comeBack + 1);
    expect(await start('1.1.0').comeBack()).toBeNull();
  });

  it('refuses while there is nothing to restart into', async () => {
    const { start } = computer({ mode: 'off' });
    await expect(start().restart()).rejects.toMatchObject({ code: 'not-ready' });
  });
});

describe("what's new", () => {
  it('shows the notes the first time the new version runs, and never again', async () => {
    const { start } = computer();
    expect(await start().whatsNew()).toBeNull();
    await pass(TIMES.first);
    expect(await start('1.1.0').whatsNew()).toEqual({ version: '1.1.0', from: '1.0.0', notes: '- A clock' });
    expect(await start('1.1.0').whatsNew()).toBeNull();
  });

  it('has nothing to say about a version it never heard of, or after a damaged file', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { start, data } = computer({ mode: 'off' });
    await start().whatsNew();
    expect(await start('1.2.0').whatsNew()).toBeNull();
    await data.write('updates.json', new TextEncoder().encode('{"ran": '));
    expect(await start('1.3.0').whatsNew()).toBeNull();
  });
});
