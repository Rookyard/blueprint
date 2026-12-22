/** Every file in the project, kept ready so the command box opens without waiting. */
import { create } from 'zustand';
import type { ProjectPath } from '../../shared';
import { api } from '../api';
import { useProject } from '../state/project';

export const useFileList = create<{ paths: ProjectPath[]; ready: boolean }>(() => ({
  paths: [],
  ready: false,
}));

/** Follows the open project. Starts once, when the app does. */
export function startFileList(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let round = 0;
  const load = async () => {
    const mine = ++round;
    if (!useProject.getState().current) return useFileList.setState({ paths: [], ready: false });
    const paths = await api.files.all().catch(() => null);
    if (paths && mine === round) useFileList.setState({ paths, ready: true });
  };
  const stops = [
    useProject.subscribe((s, before) => {
      if (s.current?.id !== before.current?.id) void load();
    }),
    api.on('files:changed', (changes) => {
      if (changes.every((c) => c.type === 'changed')) return;
      clearTimeout(timer);
      timer = setTimeout(load, 250);
    }),
  ];
  void load();
  return () => {
    round++;
    clearTimeout(timer);
    for (const stop of stops) stop();
  };
}
