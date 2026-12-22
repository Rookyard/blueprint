import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { argumentsFor, askShell, whatToAdd } from './login-shell';

describe('what the shell knows', () => {
  it("puts the shell's folders first and keeps what we were given", () => {
    const added = whatToAdd(
      { PATH: '/usr/bin:/bin', HOME: '/Users/sam', LANG: 'nl_NL.UTF-8' },
      {
        PATH: '/opt/homebrew/bin:/usr/bin:/Users/sam/.nvm/versions/node/v24.1.0/bin::relative',
        HOME: '/somewhere/else',
        LANG: 'C',
        CLAUDE_CONFIG_DIR: '/Users/sam/.claude-work',
        SHLVL: '1',
        PWD: '/Users/sam',
        _: '/usr/bin/env',
        ELECTRON_RUN_AS_NODE: '1',
        NODE_OPTIONS: '',
      },
    );
    expect(added).toEqual({
      PATH: '/opt/homebrew/bin:/usr/bin:/Users/sam/.nvm/versions/node/v24.1.0/bin:/bin',
      CLAUDE_CONFIG_DIR: '/Users/sam/.claude-work',
    });
  });

  it('starts every kind of shell the way it understands', () => {
    expect(argumentsFor('/bin/zsh', 'x')).toEqual(['-l', '-i', '-c', 'x']);
    expect(argumentsFor('/bin/tcsh', 'x')).toEqual(['-ic', 'x']);
  });
});

// Windows has no such shell, and nothing here runs there.
describe.skipIf(process.platform === 'win32')('asking a real shell', () => {
  let home: string;
  beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), 'login-shell-'));
  });
  afterEach(() => rm(home, { recursive: true, force: true }));
  const env = () => ({ HOME: home, PATH: '/usr/bin:/bin', SHELL: '/bin/bash' });

  it('hears what its files set, past whatever else they print', async () => {
    await writeFile(
      path.join(home, '.bash_profile'),
      `echo "Welcome back"\nexport PATH="$HOME/it's here/bin:$PATH"\nexport COLOR_OF_TEA='two\nlines'\n`,
    );
    const theirs = await askShell('/bin/bash', env());
    expect(theirs?.PATH).toContain(`${home}/it's here/bin:`);
    expect(theirs?.COLOR_OF_TEA).toBe('two\nlines');
  });

  it("doesn't wait forever for one that asks a question", async () => {
    await writeFile(path.join(home, '.bash_profile'), 'sleep 60\n');
    const start = Date.now();
    expect(await askShell('/bin/bash', env(), 400)).toBeNull();
    expect(Date.now() - start).toBeLessThan(3000);
  });

  it('says so when there is no such shell', async () => {
    expect(await askShell('/no/such/shell', env())).toBeNull();
  });
});
