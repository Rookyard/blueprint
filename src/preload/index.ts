import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { Bridge } from '../shared/api';

const listeners = new Map<string, Set<(payload: unknown) => void>>();
ipcRenderer.on('event', (_event, name: string, payload: unknown) => {
  for (const listener of [...(listeners.get(name) ?? [])]) listener(payload);
});

const bridge: Bridge = {
  call: (domain, method, args) => ipcRenderer.invoke('api', domain, method, args),
  on: (name, listener) => {
    const set = listeners.get(name) ?? new Set();
    set.add(listener);
    listeners.set(name, set);
    return () => {
      set.delete(listener);
    };
  },
  pathOf: (file) => webUtils.getPathForFile(file),
};
contextBridge.exposeInMainWorld('bridge', bridge);
