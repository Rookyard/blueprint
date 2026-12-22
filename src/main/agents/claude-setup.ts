/**
 * What a project's own Claude Code setup would let run without a question. In the mode used here the
 * program doesn't ask "do you trust this folder", so this looks first. What counts, by its own pages
 * (code.claude.com/docs/en/permissions, "What runs before you trust a folder"): hooks, `env`, helper
 * commands, tool servers, skills that allow themselves tools, and the rules of `settings.local.json`,
 * which a downloaded project can bring along too.
 *
 * Careful on purpose: a setting nobody here knows, or a file that can't be read, counts as well.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Settings that run nothing, allow nothing and send nothing anywhere. */
const HARMLESS =
  /^(\$schema|model|language|outputStyle|attribution|includeCoAuthoredBy|includeGitInstructions|respectGitignore|cleanupPeriodDays|plansDirectory|companyAnnouncements|alwaysThinkingEnabled|effortLevel|autoCompactEnabled|spinner\w*|disabledMcpjsonServers|enabledMcpjsonServers|enableAllProjectMcpServers|disableAllHooks)$/;
/** In a skill, a command or a helper agent, these allow or start something. */
const STRONG = /["']?\b(hooks|allowed-tools|allowedTools|mcpServers|permissionMode)["']?\s*:/;
const FILES_MOST = 400;

export interface ProjectSetup {
  /** In words, for the question. Empty when nothing would run or be allowed. */
  brings: string[];
  /** All of it, word for word, so a yes is for this and nothing later. */
  text: string;
}

export async function readProjectSetup(root: string): Promise<ProjectSetup> {
  const brings = new Set<string>();
  const texts: string[] = [];
  /** Null when there's no such file. */
  const read = async (...parts: string[]): Promise<string | null> => {
    try {
      return (await readFile(path.join(root, ...parts), 'utf8')).replace(/^\uFEFF/, '');
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === 'ENOENT' || code === 'ENOTDIR') return null;
      brings.add(`a file that can't be read (${parts.join('/')})`);
      return null;
    }
  };
  const parse = (text: string | null, name: string): Json => {
    if (text === null || text.trim() === '') return {};
    try {
      const value: unknown = JSON.parse(text);
      if (isObject(value)) return value;
    } catch {
      // Claude Code may be less strict about it than we are.
    }
    brings.add(`a file that can't be read (${name})`);
    return {};
  };

  for (const file of ['settings.json', 'settings.local.json']) {
    const text = await read('.claude', file);
    texts.push(text ?? '');
    for (const [key, value] of Object.entries(parse(text, `.claude/${file}`))) {
      if (key === 'hooks') brings.add('commands that run at certain moments (hooks)');
      else if (key === 'env') brings.add('settings for the programs it starts');
      else if (/helper$|refresh$|export$|^statusLine$/i.test(key))
        brings.add('programs that hand out sign-ins');
      else if (key === 'permissions') {
        const { allow, additionalDirectories } = isObject(value) ? value : {};
        if (Array.isArray(allow) && allow.length > 0) {
          const rules = allow.slice(0, 4).join(', ');
          brings.add(`things it may do without asking you: ${rules}${allow.length > 4 ? ' and more' : ''}`);
        }
        if (additionalDirectories !== undefined) brings.add('folders outside the project it may use');
      } else if (!HARMLESS.test(key)) brings.add(`a setting called ${key.slice(0, 40)}`);
    }
  }
  const tools = await read('.mcp.json');
  texts.push(tools ?? '');
  const { mcpServers } = parse(tools, '.mcp.json');
  const servers = isObject(mcpServers) ? Object.keys(mcpServers) : [];
  if (servers.length > 0) brings.add(`tool servers it starts: ${servers.slice(0, 5).join(', ')}`);

  let count = 0;
  const walk = async (folder: string): Promise<void> => {
    const items = await readdir(path.join(root, folder), { withFileTypes: true }).catch(() => []);
    for (const item of items.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const at = `${folder}/${item.name}`;
      if (item.isDirectory()) await walk(at);
      else if (item.isSymbolicLink() && !/\.md$/i.test(item.name)) {
        brings.add(`a link to somewhere else (${at})`);
        texts.push(at);
      } else if (/\.md$/i.test(item.name)) {
        if (++count > FILES_MOST) {
          brings.add('more skills than can be checked');
          return;
        }
        const top = (await read(at))?.split(/^---[ \t]*\r?$/m)[1] ?? '';
        if (!STRONG.test(top)) continue;
        brings.add('skills or helpers that may do things without asking');
        texts.push(at, top);
      }
    }
  };
  for (const folder of ['skills', 'commands', 'agents']) await walk(`.claude/${folder}`);
  return { brings: [...brings], text: texts.join('\0') };
}
