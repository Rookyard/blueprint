// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Emitter } from '../../../core/emitter';
import type { ApiClient, TerminalInfo } from '../../../shared';

/** A stand-in for the desktop side, with the same promises about order. */
function desktop() {
  const emitter = new Emitter();
  const infos = new Map<string, TerminalInfo>();
  const text = new Map<string, string>();
  const received: Record<string, number> = {};
  let count = 0;
  const terminal = {
    shells: async () => [{ id: 'pwsh', name: 'PowerShell', path: 'pwsh.exe' }],
    list: async () => [...infos.values()],
    create: async () => {
      const id = `t${++count}`;
      const info: TerminalInfo = {
        id,
        title: `PowerShell ${count}`,
        shell: 'pwsh',
        cwd: 'C:\\',
        running: true,
      };
      infos.set(id, info);
      text.set(id, '');
      emitter.emit('terminal:changed', info);
      return info;
    },
    history: async (id: string) => text.get(id) ?? '',
    replay: vi.fn(async (id: string) => ({ text: text.get(id) ?? '', end: (text.get(id) ?? '').length })),
    received: async (id: string, n: number) => {
      received[id] = (received[id] ?? 0) + n;
    },
    write: vi.fn(async () => {}),
    resize: async () => {},
    restart: vi.fn(),
    rename: async (id: string, title: string) => {
      const info = { ...(infos.get(id) as TerminalInfo), title, named: true };
      infos.set(id, info);
      return info;
    },
    close: vi.fn(async (id: string) => {
      infos.delete(id);
    }),
  };
  const print = (id: string, piece: string) => {
    const all = (text.get(id) ?? '') + piece;
    text.set(id, all);
    emitter.emit('terminal:data', { id, data: piece, end: all.length });
  };
  const end = (id: string, exitCode: number) => {
    const info = { ...(infos.get(id) as TerminalInfo), running: false, exitCode };
    emitter.emit('terminal:changed', info);
  };
  const client = { on: emitter.on, terminal } as unknown as ApiClient;
  return { client, terminal, print, end, received };
}

let pc: ReturnType<typeof desktop>;
let store: typeof import('./terminals');
beforeEach(async () => {
  // Each test gets its own copy of the module, which keeps its terminals to itself.
  vi.resetModules();
  pc = desktop();
  (await import('../../api')).connectApi(pc.client);
  store = await import('./terminals');
});

const shown = (id: string) => {
  const buffer = store.screenOf(id)?.term.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < (buffer?.length ?? 0); i++)
    lines.push(buffer?.getLine(i)?.translateToString(true) ?? '');
  return lines.join('\n').trimEnd();
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

describe('the list of terminals', () => {
  it('opens one, and one only for a double click', async () => {
    await Promise.all([store.newTerminal(), store.newTerminal()]);
    expect(store.useTerminals.getState().list).toHaveLength(1);
    expect(store.useTerminals.getState().active).toBe('t1');
  });

  it('shows output once, in order, also when it arrives while the screen is being filled', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const real = pc.terminal.replay.getMockImplementation() as (id: string) => Promise<never>;
    pc.terminal.replay.mockImplementation(async (id: string) => {
      const answer = await real(id);
      await gate;
      return answer;
    });
    await store.newTerminal();
    pc.print('t1', 'one ');
    pc.print('t1', 'two ');
    release();
    await settle();
    pc.print('t1', 'three');
    await settle();
    expect(shown('t1')).toBe('one two three');
    expect(pc.received.t1).toBe('one two three'.length);
  });

  it('closes the tab after a clean exit, and keeps it when something went wrong', async () => {
    await store.newTerminal();
    await store.newTerminal();
    pc.end('t1', 0);
    await settle();
    expect(store.useTerminals.getState().list.map((t) => t.id)).toEqual(['t2']);
    pc.end('t2', 1);
    await settle();
    expect(store.useTerminals.getState().list).toHaveLength(1);
    expect(shown('t2')).toContain('This shell ended with code 1. Press Enter to start it again');
  });

  it('picks the neighbor when the active one closes, and closes the panel after the last', async () => {
    const workspace = await import('../../workspace/store');
    workspace.togglePanel('bottom', 'terminal', true);
    for (let i = 0; i < 3; i++) await store.newTerminal();
    store.showOne('t2');
    await store.closeTerminal('t2');
    expect(store.useTerminals.getState().active).toBe('t3');
    await store.closeTerminal('t3');
    expect(store.useTerminals.getState().active).toBe('t1');
    await store.closeTerminal('t1');
    expect(workspace.useWorkspace.getState().bottom.open).toBe(false);
    expect(pc.terminal.close).toHaveBeenCalledTimes(3);
  });

  it("shows the program's title until the person gives the tab a name", async () => {
    const info = await store.newTerminal();
    if (!info) throw new Error('no terminal');
    pc.print('t1', '\x1b]0;npm run dev\x07');
    await settle();
    const { running } = store.useTerminals.getState();
    expect(store.nameOf(info, running.t1)).toBe('npm run dev');
    await store.renameTerminal('t1', 'Server');
    const named = store.useTerminals.getState().list[0];
    expect(named && store.nameOf(named, running.t1)).toBe('Server');
  });
});
