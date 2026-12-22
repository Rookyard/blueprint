/** v0 of the list of agents. Owned by the `connections` area, which checks every line of it. */
import type { AgentKindInfo } from '../../../shared';

export const PRACTICE_KIND = 'practice';
export const OWN_KIND = 'blueprint-key';

export const agentCatalog: AgentKindInfo[] = [
  {
    kind: 'claude-code',
    name: 'Claude Code',
    maker: 'Anthropic',
    connect: 'installed',
    needs: 'Claude Code installed and signed in on this computer.',
    accounts: 'many',
  },
  {
    kind: 'codex',
    name: 'Codex',
    maker: 'OpenAI',
    connect: 'installed',
    needs: 'Codex installed and signed in on this computer.',
    accounts: 'many',
  },
  {
    kind: 'gemini-cli',
    name: 'Gemini CLI',
    maker: 'Google',
    connect: 'installed',
    needs: 'Gemini CLI installed and signed in on this computer.',
    accounts: 'one',
  },
  {
    kind: OWN_KIND,
    name: 'Your own API key',
    maker: 'Any provider',
    connect: 'api-key',
    needs: 'A key from the provider you want to use. It stays in Windows secure storage.',
    accounts: 'many',
  },
  {
    kind: PRACTICE_KIND,
    name: 'Practice agent',
    maker: 'Comes with the app',
    connect: 'practice',
    needs: 'Nothing. It follows a script in the practice project, so you can look around first.',
    accounts: 'one',
  },
];
