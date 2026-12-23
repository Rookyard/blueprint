/**
 * The browser preview. The address can jump straight to a state, for screenshots and tests:
 *   ?at=opening | setup | home | workspace   where to start
 *   ?at=first                                the film of the very first start, on a made-up desk (desk.tsx)
 *   &theme=night  &name=Sam  &motion=calm    settings
 *   &agent=practice                          with the practice agent connected
 *   &projects=6                              with that many made-up projects in the recent list
 *   &programs=some                           as if a few agent programs were installed
 *   &git=clash                               git in another state: see `GitStory` in pretend-git.ts
 *   &update=ready                            a new version: found, by-hand, getting, ready, newest or news
 *   &tour=on                                 being shown around, as when a first project opens
 */
import './storage';
import { mount } from '../renderer/app/mount';
import type { ThemeId } from '../shared';
import { createMemoryApi } from './memory-api';
import type { GitStory } from './pretend-git';
import { pretendNews, pretendStates } from './pretend-updates';
import { madeUpProjects } from './projects';

const query = new URLSearchParams(location.search);
const at = query.get('at');
const settled = at === 'home' || at === 'workspace';
const update = query.get('update') ?? '';
const api = createMemoryApi({
  // The window on the made-up desk waits behind the film.
  firstOpening:
    at === 'behind'
      ? new Promise((resolve) => addEventListener('message', () => resolve(), { once: true }))
      : undefined,
  git: (query.get('git') as GitStory | null) ?? undefined,
  update: pretendStates[update === 'news' ? 'newest' : update],
  news: update === 'news' ? pretendNews : null,
  recent: madeUpProjects(Number(query.get('projects') ?? 0)),
  settings: {
    name: query.get('name') ?? (settled ? 'Sam' : ''),
    setupDone: settled,
    // Pictures of other things shouldn't have it in them.
    walkthrough: { state: settled && query.get('tour') !== 'on' ? 'done' : 'waiting' },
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
      : query.get('programs') === 'apps'
        ? [
            {
              kind: 'claude-code',
              found: false,
              signedIn: 'unknown',
              desktopApp: { name: 'Claude', why: 'no-program' },
              looked: ['C:\\Users\\you\\.local\\bin', 'C:\\Users\\you\\AppData\\Roaming\\npm'],
              linux: ['Ubuntu'],
            },
            {
              kind: 'codex',
              found: false,
              signedIn: 'unknown',
              desktopApp: { name: 'ChatGPT', why: 'locked' },
            },
          ]
        : [],
  agents:
    query.get('agent') === 'practice'
      ? [
          {
            id: 'agent_practice',
            kind: 'practice',
            name: 'Practice agent',
            color: 5,
            auth: 'none',
            hasKey: false,
            addedAt: new Date().toISOString(),
          },
        ]
      : [],
});
if (at === 'workspace') await api.projects.openSample();
if (at === 'first') void import('./desk').then(({ showDesk }) => showDesk(query));
else mount(api);
