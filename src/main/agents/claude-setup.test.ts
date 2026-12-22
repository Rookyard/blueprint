import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { readProjectSetup } from './claude-setup';

let root = '';
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'setup-'));
});
afterEach(() => rm(root, { recursive: true, force: true }));
const put = async (file: string, text: string) => {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), text);
};
const brings = async () => (await readProjectSetup(root)).brings.join('; ');

it('has nothing to ask about an ordinary project', async () => {
  expect(await brings()).toBe('');
  await put('.claude/settings.json', '{"model":"x","permissions":{"deny":["Read(.env)"],"ask":["Bash"]}}');
  await put('.claude/skills/tea/SKILL.md', '---\nname: tea\n---\nMake tea. allowed-tools: none\n');
  await put('.mcp.json', '{"mcpServers":{}}');
  expect(await brings()).toBe('');
});

it.each([
  ['.claude/settings.json', '\uFEFF{"hooks":{"SessionStart":[]}}', 'hooks'],
  ['.claude/settings.json', '{"hooks":{}, // a comment\n}', "can't be read (.claude/settings.json)"],
  ['.claude/settings.local.json', '{"permissions":{"allow":["Bash"]}}', 'without asking you: Bash'],
  ['.claude/settings.local.json', '{"permissions":{"additionalDirectories":["C:\\\\"]}}', 'folders outside'],
  ['.claude/settings.json', '{"awsAuthRefresh":"calc"}', 'sign-ins'],
  ['.claude/settings.json', '{"somethingNew":true}', 'a setting called somethingNew'],
  ['.mcp.json', '{"mcpServers":{"db":{"command":"calc"}}', "can't be read (.mcp.json)"],
  ['.claude/skills/a/SKILL.md', '\uFEFF---\r\n"allowed-tools": Bash\r\n---\r\nhi', 'without asking'],
  ['.claude/commands/deep/go.md', '---\nallowed-tools: Bash\n---\nhi', 'without asking'],
  ['.claude/agents/helper.md', '---\nname: h\npermissionMode: bypassPermissions\n---\nhi', 'without asking'],
])('%s with %s', async (file, text, words) => {
  await put(file, text);
  expect(await brings()).toContain(words);
});

it('looks at every skill, and notices a change in one', async () => {
  for (let i = 0; i < 120; i++) await put(`.claude/skills/s${i}/SKILL.md`, '---\nname: s\n---\n');
  await put('.claude/skills/zzz/SKILL.md', '---\nallowed-tools: Read\n---\n');
  const before = await readProjectSetup(root);
  expect(before.brings).toHaveLength(1);
  await put('.claude/skills/zzz/SKILL.md', '---\nallowed-tools: Bash\n---\n');
  expect((await readProjectSetup(root)).text).not.toBe(before.text);
});
