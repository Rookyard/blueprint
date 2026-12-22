import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { ApiClient } from '../../shared';
import { PRODUCT } from '../../shared';
import { connectApi } from '../api';
import { startAgents } from '../state/agents';
import { startGraph } from '../state/graph';
import { startHistory } from '../state/history';
import { startNotes } from '../state/notes';
import { startProject } from '../state/project';
import { startSettings } from '../state/settings';
import { ThemeProvider } from '../styles/ThemeProvider';
import '../styles/base.css';
import { App } from './App';
import './features';

export async function mount(api: ApiClient) {
  connectApi(api);
  document.title = PRODUCT.name;
  startGraph();
  startHistory();
  startNotes();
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
