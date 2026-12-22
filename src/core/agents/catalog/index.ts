/**
 * The agents people can connect. Everything here is a fact someone relies on: a command they'll paste
 * into a terminal, or what a provider allows. The sources and dates are in docs/AGENTS.md. Check them
 * there before changing a line. The commands are for PowerShell on Windows, and for Terminal on a Mac.
 */
import { type AgentKindInfo, system } from '../../../shared';

const forHere = (windows: string, mac: string) => (system.system === 'mac' ? mac : windows);

export const PRACTICE_KIND = 'practice';
export const OWN_KIND = 'blueprint-key';
/** A program of the person's own choice that speaks the Agent Client Protocol. */
export const CUSTOM_KIND = 'custom';

export const agentCatalog: AgentKindInfo[] = [
  {
    kind: 'claude-code',
    name: 'Claude Code',
    maker: 'Anthropic',
    connect: 'installed',
    needs: 'A paid Claude plan, or an API key from the Claude Console.',
    install: {
      command: forHere(
        'irm https://claude.ai/install.ps1 | iex',
        'curl -fsSL https://claude.ai/install.sh | bash',
      ),
      docs: 'https://code.claude.com/docs/en/setup',
    },
    signIn: { command: 'claude auth login', docs: 'https://code.claude.com/docs/en/authentication' },
    terms: {
      summary:
        'Anthropic lets you sign in to its own unchanged program with your plan, and that program is what runs here. Its plan limits are meant for one person working normally. For anything automated or for other people, use an API key.',
      source: 'https://code.claude.com/docs/en/legal-and-compliance',
    },
    accounts: 'many',
    takesKey: { name: 'Claude Console key', keysPage: 'https://platform.claude.com/keys/api-keys' },
  },
  {
    kind: 'codex',
    name: 'Codex',
    maker: 'OpenAI',
    connect: 'installed',
    needs: 'A ChatGPT plan that includes Codex, or an OpenAI API key given to Codex itself.',
    install: {
      command: forHere(
        'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"',
        'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
      ),
      docs: 'https://github.com/openai/codex#quickstart',
    },
    signIn: { command: 'codex login', docs: 'https://learn.chatgpt.com/docs/auth' },
    terms: {
      summary:
        'OpenAI offers the way in that is used here, the Codex app server, for building Codex into other apps. Your use counts toward your own ChatGPT plan or API account.',
      source: 'https://learn.chatgpt.com/docs/app-server',
    },
    accounts: 'many',
  },
  {
    kind: 'copilot',
    name: 'GitHub Copilot CLI',
    maker: 'GitHub',
    connect: 'installed',
    needs: 'A GitHub Copilot plan. With a plan from work, your company has to allow the CLI.',
    install: {
      command: forHere('winget install GitHub.Copilot', 'curl -fsSL https://gh.io/copilot-install | bash'),
      docs: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli',
    },
    signIn: {
      command: 'copilot login',
      docs: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli',
    },
    terms: {
      summary:
        "GitHub documents running Copilot CLI inside other editors. It's a public preview, so it can change. Your use counts toward your own Copilot plan.",
      source: 'https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server',
    },
    accounts: 'one',
  },
  {
    kind: 'antigravity',
    name: 'Antigravity CLI',
    maker: 'Google',
    connect: 'installed',
    needs: 'A Google account. Free accounts and Google AI plans both work.',
    install: {
      command: forHere(
        'irm https://antigravity.google/cli/install.ps1 | iex',
        'curl -fsSL https://antigravity.google/cli/install.sh | bash',
      ),
      docs: 'https://github.com/google-antigravity/antigravity-cli#installation',
    },
    signIn: { command: 'agy acp --login', docs: 'https://antigravity.google/docs/ide/extensions/acp' },
    terms: {
      summary:
        "Google's terms allow running its unchanged program inside another app's window. They don't allow using its sign-in outside that program, or sharing one account between people.",
      source: 'https://antigravity.google/terms',
    },
    accounts: 'one',
    takesKey: { name: 'Gemini API key', keysPage: 'https://aistudio.google.com/apikey' },
  },
  {
    kind: 'gemini-cli',
    name: 'Gemini CLI',
    maker: 'Google',
    connect: 'installed',
    needs:
      'A paid Gemini API key, or a Gemini Code Assist license from work. Free accounts and Google AI plans moved to Antigravity CLI in June 2026.',
    install: {
      command: 'npm install -g @google/gemini-cli',
      docs: 'https://github.com/google-gemini/gemini-cli#-installation',
    },
    signIn: { command: 'gemini', docs: 'https://geminicli.com/docs/get-started/authentication/' },
    terms: {
      summary:
        'Google documents this way of running Gemini CLI inside other apps. Its sign-in may only be used by Gemini CLI itself, and that is all that uses it here.',
      source: 'https://geminicli.com/docs/resources/tos-privacy/',
    },
    accounts: 'many',
    takesKey: { name: 'Gemini API key', keysPage: 'https://aistudio.google.com/apikey' },
  },
  {
    kind: 'grok-build',
    name: 'Grok Build',
    maker: 'SpaceXSI',
    connect: 'installed',
    needs: 'A SpaceXSI account, or an xAI API key. The Cursor CLI became part of this in November 2026.',
    install: {
      command: forHere(
        'irm https://x.ai/cli/unified/install.ps1 | iex',
        'curl -fsSL https://x.ai/cli/unified/install.sh | bash',
      ),
      docs: 'https://docs.grok.com/build/overview',
    },
    signIn: { command: 'grok login', docs: 'https://docs.grok.com/build/overview' },
    terms: {
      summary:
        'Its makers document this way of running it inside other apps. An account is for one person and may not be shared.',
      source: 'https://spacexsi.com/legal/terms-of-service',
    },
    accounts: 'one',
    takesKey: { name: 'xAI API key', keysPage: 'https://console.x.ai' },
  },
  {
    kind: 'opencode',
    name: 'OpenCode',
    maker: 'Anomaly, open source',
    connect: 'installed',
    needs: 'OpenCode, set up with whichever model provider you like.',
    install: {
      command: 'npm install -g @opencode/cli@latest',
      docs: 'https://github.com/anomalyco/opencode#installation',
    },
    signIn: { command: 'opencode auth login', docs: 'https://opencode.ai/docs/acp' },
    accounts: 'one',
  },
  {
    kind: 'goose',
    name: 'goose',
    maker: 'the goose project, open source',
    connect: 'installed',
    needs: 'goose, set up with whichever model provider you like.',
    install: {
      command: forHere(
        'Invoke-WebRequest -Uri "https://raw.githubusercontent.com/aaif-goose/goose/main/download_cli.ps1" -OutFile "download_cli.ps1"; .\\download_cli.ps1',
        'curl -fsSL https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh | bash',
      ),
      docs: 'https://goose-docs.ai/docs/getting-started/installation',
    },
    signIn: { command: 'goose configure', docs: 'https://goose-docs.ai/docs/guides/acp-clients' },
    accounts: 'one',
  },
  {
    kind: OWN_KIND,
    name: 'Your own API key',
    maker: 'Any provider',
    connect: 'api-key',
    needs: 'A key from the provider you want to use. You pay that provider for what you use.',
    accounts: 'many',
    keyProviders: [
      {
        id: 'anthropic',
        name: 'Anthropic',
        keysPage: 'https://platform.claude.com/keys/api-keys',
        customAddress: false,
        needsKey: true,
      },
      {
        id: 'openai',
        name: 'OpenAI',
        keysPage: 'https://platform.openai.com/api-keys',
        customAddress: false,
        needsKey: true,
      },
      {
        id: 'google',
        name: 'Google Gemini',
        keysPage: 'https://aistudio.google.com/apikey',
        customAddress: false,
        needsKey: true,
      },
      {
        id: 'openrouter',
        name: 'OpenRouter',
        keysPage: 'https://openrouter.ai/settings/keys',
        customAddress: false,
        needsKey: true,
      },
      {
        id: 'ollama',
        name: 'Ollama, on this computer',
        keysPage: 'https://docs.ollama.com',
        customAddress: true,
        usualAddress: 'http://localhost:11434/v1',
        needsKey: false,
      },
      {
        id: 'lmstudio',
        name: 'LM Studio, on this computer',
        keysPage: 'https://lmstudio.ai/docs/developer/openai-compat',
        customAddress: true,
        usualAddress: 'http://localhost:1234/v1',
        needsKey: false,
      },
      {
        id: 'custom',
        name: 'Another server',
        keysPage: '',
        customAddress: true,
        needsKey: false,
      },
    ],
  },
  {
    kind: CUSTOM_KIND,
    name: 'Another agent',
    maker: 'Any program that speaks ACP',
    connect: 'installed',
    needs: 'The command that starts an agent speaking the Agent Client Protocol.',
    terms: {
      summary:
        "This runs whatever you type, and it can reach everything you can on this computer. Only use a program you trust. Its maker's terms apply.",
      source: 'https://agentclientprotocol.com/get-started/registry',
    },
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

export const kindInfo = (kind: string): AgentKindInfo | undefined =>
  agentCatalog.find((info) => info.kind === kind);
