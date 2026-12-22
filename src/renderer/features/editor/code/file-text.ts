/** The saved text of a file, shared by every piece of code that shows it and kept current. */

import { useEffect } from 'react';
import { create } from 'zustand';
import type { ProjectPath } from '../../../../shared';
import { api } from '../../../api';

type Entry = { state: 'reading' } | { state: 'here'; text: string } | { state: 'missing' };
const useTexts = create<Record<ProjectPath, Entry>>(() => ({}));
const watchers = new Map<ProjectPath, number>();
let listening = false;

async function load(path: ProjectPath) {
  let entry: Entry;
  try {
    const file = await api.files.read(path);
    entry = file.text === null ? { state: 'missing' } : { state: 'here', text: file.text };
  } catch {
    entry = { state: 'missing' };
  }
  if (!watchers.has(path)) return;
  const now = useTexts.getState()[path];
  if (now?.state === 'here' && entry.state === 'here' && now.text === entry.text) return;
  useTexts.setState({ [path]: entry });
}
function listen() {
  if (listening) return;
  listening = true;
  api.on('files:changed', (changes) => {
    for (const change of changes) if (watchers.has(change.path)) void load(change.path);
  });
}

/** Null path: nothing to read. */
export function useFileText(path: ProjectPath | null): Entry {
  const entry = useTexts((s) => (path === null ? undefined : s[path]));
  useEffect(() => {
    if (path === null) return;
    listen();
    const count = watchers.get(path) ?? 0;
    watchers.set(path, count + 1);
    if (count === 0) void load(path);
    return () => {
      const left = (watchers.get(path) ?? 1) - 1;
      if (left > 0) watchers.set(path, left);
      else {
        watchers.delete(path);
        const { [path]: _gone, ...rest } = useTexts.getState();
        useTexts.setState(rest, true);
      }
    };
  }, [path]);
  return entry ?? { state: 'reading' };
}
