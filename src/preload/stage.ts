import { contextBridge, ipcRenderer } from 'electron';
import type { StageBridge } from '../shared/stage';

const stage: StageBridge = {
  info: () => ipcRenderer.invoke('stage-info'),
  tell: (news) => ipcRenderer.send('stage', news),
  on: (listener) => {
    ipcRenderer.on('stage', (_event, word: 'ready' | 'skip') => listener(word));
  },
};
contextBridge.exposeInMainWorld('stage', stage);
