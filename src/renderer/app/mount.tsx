import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { ApiClient } from '../../shared';
import { PRODUCT, system } from '../../shared';
import { connectApi } from '../api';
import { startAgents } from '../state/agents';
import { startDebug } from '../state/debug';
import { startGit } from '../state/git';
import { startGraph } from '../state/graph';
import { startHistory } from '../state/history';
import { startNotes } from '../state/notes';
import { startProject } from '../state/project';
import { startSettings } from '../state/settings';
import { startUpdates } from '../state/updates';
import { ThemeProvider } from '../styles/ThemeProvider';
import '../styles/base.css';
import { App } from './App';
import './features';
import { startSelectAll } from './select-all';

export async function mount(api: ApiClient) {
  connectApi(api);
  document.title = PRODUCT.name;
  document.documentElement.dataset.system = system.system;
  startGraph();
  startHistory();
  startGit();
  startDebug();
  startUpdates();
  startNotes();
  startSelectAll();
  await Promise.all([startSettings(), startProject(), startAgents()]);
  const root = document.getElementById('root');
  if (!root) return;
  createRoot(root).render(
    <StrictMode>
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </StrictMode>,
  );
}
