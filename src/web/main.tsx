/**
 * The browser preview. The address can jump straight to a state, for screenshots and tests:
 *   ?at=opening | setup | home | workspace   where to start
 *   &theme=night  &name=Sam  &motion=calm    settings
 *   &agent=practice                          with the practice agent connected
 *   &programs=some                           as if a few agent programs were installed
 */
import { mount } from '../renderer/app/mount';
import type { ThemeId } from '../shared';
import { createMemoryApi } from './memory-api';

const query = new URLSearchParams(location.search);
const at = query.get('at');
const settled = at === 'home' || at === 'workspace';
const api = createMemoryApi({
  settings: {
    name: query.get('name') ?? (settled ? 'Sam' : ''),
    setupDone: settled,
    appearance: {
      theme: (query.get('theme') as ThemeId | null) ?? 'auto',
      motion: query.get('motion') === 'calm' ? 'calm' : 'system',
      opening: settled || at === 'setup' ? 'never' : 'always',
    },
  },
  detected:
    query.get('programs') === 'some'
      ? [
          { kind: 'claude-code', found: true, version: '2.1', signedIn: 'yes', signedInWith: 'plan' },
          { kind: 'codex', found: true, version: '0.150', signedIn: 'no' },
          { kind: 'gemini-cli', found: true, version: '0.71', signedIn: 'unknown' },
        ]
      : [],
  agents:
    query.get('agent') === 'practice'
      ? [
          {
            id: 'agent_practice',
            kind: 'practice',
            name: 'Practice agent',
            color: 0,
            auth: 'none',
            hasKey: false,
            addedAt: new Date().toISOString(),
          },
        ]
      : [],
});
if (at === 'workspace') await api.projects.openSample();
mount(api);
