/** Just enough of the app's api for the editor's tests, with a disk other people can write to. */

import { Emitter } from '../../../../core/emitter';
import {
  type Actor,
  type ApiClient,
  AppError,
  type Completion,
  type Diagnostic,
  type FileContent,
  type HoverInfo,
  type Location,
  type SymbolNode,
} from '../../../../shared';
import { connectApi } from '../../../api';

export const agent: Actor = { kind: 'agent', agentId: 'a1', sessionId: 's1', name: 'Kit' };
const hashOf = (text: string) => `${text.length}:${text}`;

/** One for all tests in a file: the editor starts listening once, like in the app. */
const emitter = new Emitter();

export function fakeApi(files: Record<string, string>) {
  const disk = new Map(Object.entries(files));
  const help = {
    hover: null as HoverInfo | null,
    definition: [] as Location[],
    references: [] as Location[],
    complete: [] as Completion[],
    diagnostics: [] as Diagnostic[],
    symbols: [] as SymbolNode[],
    drafts: [] as Array<[string, string | null]>,
  };
  /** Runs right before a save reaches the disk, to play an agent that's faster. */
  const hooks: { beforeSave?: () => void } = {};
  const announce = (path: string, type: 'added' | 'changed' | 'removed', actor: Actor) =>
    emitter.emit('files:changed', [{ path, type, kind: 'file', actor }]);

  const read = async (path: string): Promise<FileContent> => {
    const text = disk.get(path);
    if (text === undefined) throw new AppError('no-file', `${path} isn't there anymore.`);
    if (text.includes('\0')) {
      return {
        path,
        text: null,
        reason: 'binary',
        hash: hashOf(text),
        size: text.length,
        eol: 'lf',
        readonly: false,
      };
    }
    return { path, text, hash: hashOf(text), size: text.length, eol: 'lf', readonly: false };
  };
  const api = {
    on: emitter.on,
    files: {
      read,
      list: async () => [],
      all: async () => [...disk.keys()],
      save: async ({ path, text, baseHash }: { path: string; text: string; baseHash: string | null }) => {
        hooks.beforeSave?.();
        const now = disk.get(path);
        const diskHash = now === undefined ? null : hashOf(now);
        if (diskHash !== baseHash) return { ok: false, reason: 'changed-on-disk', diskHash };
        disk.set(path, text);
        announce(path, now === undefined ? 'added' : 'changed', { kind: 'you' });
        return { ok: true, hash: hashOf(text) };
      },
    },
    graph: {
      hover: async () => help.hover,
      definition: async () => help.definition,
      references: async () => help.references,
      complete: async () => help.complete,
      diagnostics: async () => help.diagnostics,
      parseText: async () => help.symbols,
      setDraft: async (path: string, text: string | null) => void help.drafts.push([path, text]),
    },
    history: { fileAt: async () => ({ text: null, exists: false, binary: false }) },
    app: { info: async () => ({ version: '', platform: 'web', isPreview: true, suggestedName: null }) },
  } as unknown as ApiClient;
  connectApi(api);
  return {
    api,
    disk,
    help,
    hooks,
    emitter,
    /** Someone else writes the file. */
    write(path: string, text: string, actor: Actor = agent) {
      const had = disk.has(path);
      disk.set(path, text);
      announce(path, had ? 'changed' : 'added', actor);
    },
    remove(path: string, actor: Actor = agent) {
      disk.delete(path);
      announce(path, 'removed', actor);
    },
  };
}
/** Lets promises and zero timers finish. */
export const settle = async (ms = 0) => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, i === 0 ? ms : 0));
};
