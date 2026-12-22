import { describe, expect, it } from 'vitest';
import type { AskInput } from '../../ports';
import { commandLeaves, judge, leaves, mustAsk, plainToSee, titleFrom } from './rules';

const root = 'C:\\Users\\sam\\Kettle';
const options: AskInput['options'] = [
  { id: 'y', label: 'Yes', meaning: 'allow' },
  { id: 'n', label: 'No', meaning: 'deny' },
];
const about = (a: AskInput['about'], risk: AskInput['risk'] = 'low') =>
  judge({ title: 'It', risk, options, about: a }, undefined, root);

describe('leaving the project', () => {
  it.each([
    ['src/a.ts', false],
    ['src/../a.ts', false],
    ['../a.ts', true],
    ['C:\\Users\\sam\\Kettle\\src\\a.ts', false],
    ['c:/users/SAM/kettle/a.ts', false],
    ['C:\\Users\\sam\\Kettle\\..\\secret', true],
    ['C:\\Users\\sam\\Kettle-old\\a.ts', true],
    ['D:\\x', true],
    ['~/.ssh/id_rsa', true],
    ['%USERPROFILE%\\x', true],
    ['\\\\server\\share', true],
    ['D:notes.txt', true],
    ['C:', true],
  ])('%s', (path, out) => expect(leaves(path, root)).toBe(out));

  it.each([
    ['npm test', false],
    ['npm run build -- --out=dist/x', false],
    ['cmd /c dir', false],
    ['curl https://example.com/a/../b', false],
    ['type C:\\Users\\sam\\Kettle\\a.ts', false],
    ['rm -rf ../other', true],
    ['del "C:\\Windows\\x"', true],
    ['cat ~/.npmrc', true],
    ['node x.js --config=/etc/passwd', true],
    ['echo hi > %APPDATA%\\x', true],
    ['type src\\%USERPROFILE%\\x', true],
    ['node x.js --to="$HOME/x"', true],
    ['node x.js --to="../../x"', true],
    ['type .^.\\secret.txt', true],
    ['npm test\ntype ..\\secret.txt', true],
    ['D: & dir', true],
    ['type D:secret.txt', true],
    ['git log --pretty=format:%h%n%s', false],
    ['npm run test:unit', false],
    ['git show main:src/a.ts', false],
    ['cd /c/Users/sam/Kettle && npm test > /dev/null 2>&1', false],
    ['cat /c/Users/sam/.ssh/id_rsa', true],
    ['cat /dev/sda', true],
    ['node -e "a ? b : c"', false],
  ])('%s', (command, out) => expect(commandLeaves(command, root)).toBe(out));
});

describe('what needs a yes', () => {
  it('follows the setting', () => {
    const edit = about({ kind: 'edit', paths: ['a.ts'] });
    const run = about({ kind: 'run', command: 'npm test' });
    const away = about({ kind: 'read', paths: ['D:\\x\\y.txt'] });
    expect([mustAsk(edit, 'everything', false), mustAsk(edit, 'risky', false)]).toEqual([true, false]);
    expect([mustAsk(run, 'risky', false), mustAsk(run, 'nothing', false)]).toEqual([true, false]);
    expect(mustAsk(run, 'risky', true)).toBe(false);
    expect([mustAsk(away, 'nothing', false), mustAsk(away, 'nothing', true)]).toEqual([true, false]);
    expect(away.covers).toBe('Read files in D:/x');
  });
  it('takes a driver at its word when it says something is risky', () => {
    expect(mustAsk(about({ kind: 'edit', paths: ['a.ts'] }, 'high'), 'risky', false)).toBe(true);
  });
  it('guards the packages a copy shares with the real project', () => {
    const inCopy = (command: string) =>
      judge({ title: 'It', risk: 'low', options, about: { kind: 'run', command } }, undefined, root, true);
    for (const command of ['npm ci', 'npm --silent install x', 'pnpm add y', 'yarn', 'cd web && yarn && x']) {
      expect(mustAsk(inCopy(command), 'nothing', false)).toBe(true);
    }
    for (const command of ['npm test', 'yarn test', 'npm run install-check']) {
      expect(mustAsk(inCopy(command), 'nothing', false)).toBe(false);
    }
    expect(about({ kind: 'run', command: 'npm ci' }).outside).toBe(false);
  });
  it('never lets one folder stand for another', () => {
    const both = about({ kind: 'read', paths: ['D:\\x\\a', 'E:\\y\\b'] });
    expect(both.key).not.toBe(about({ kind: 'read', paths: ['D:\\x\\a'] }).key);
    expect(both.covers).toBe('Read files in D:/x and E:/y');
  });
  it('asks before touching files that make other programs run something, also after a yes to edits', () => {
    const plain = about({ kind: 'edit', paths: ['src/a.ts'] });
    for (const path of [
      '.git/hooks/pre-commit',
      'web/.GIT/config',
      'GIT~1/hooks/pre-commit',
      '.git./config',
      '.claude/settings.json',
      '.vscode/tasks.json',
      '.mcp.json',
    ]) {
      const edit = about({ kind: 'edit', paths: [path] });
      expect(mustAsk(edit, 'risky', false)).toBe(true);
      expect(edit.key).not.toBe(plain.key);
      expect(edit.covers).toBe(`Change ${path}`);
    }
    for (const path of ['.github/workflows/ci.yml', '.gitignore', 'src/git/a.ts', 'my-longer~1.txt']) {
      expect(mustAsk(about({ kind: 'edit', paths: [path] }), 'risky', false)).toBe(false);
    }
    expect(mustAsk(about({ kind: 'read', paths: ['.git/config'] }), 'risky', false)).toBe(false);
  });
  it('always asks before what looks like a key is read and sent to a provider', () => {
    const env = about({ kind: 'read', paths: ['web/.env'] });
    expect([mustAsk(env, 'nothing', false), mustAsk(env, 'risky', true)]).toEqual([true, false]);
    expect(env.covers).toBe('Read web/.env');
    expect(env.key).not.toBe(about({ kind: 'read', paths: ['a.ts'] }).key);
    expect(mustAsk(about({ kind: 'read', paths: ['.env.example'] }), 'nothing', false)).toBe(false);
  });
  it('keeps a yes to the same command, in the same folder', () => {
    const key = (paths?: string[]) => about({ kind: 'run', command: 'npm test', paths }).key;
    expect(key(['web'])).not.toBe(key());
    expect(about({ kind: 'run', command: 'npm test', paths: ['web'] }).covers).toBe('Run npm test in web');
  });
  it("doesn't let a short title stand for everything behind it", () => {
    const one = about({ kind: 'other', exact: '{"a":1}' });
    expect(one.key).not.toBe(about({ kind: 'other', exact: '{"a":2}' }).key);
    expect(one.covers).toBe('It, exactly like this time');
  });
  it('shows what hides in a text', () => {
    expect(plainToSee('npm test\r\n\u202egpj.exe\u200b\x1b[2K')).toBe(
      'npm test\n[U+202E]gpj.exe[U+200B][U+001B][2K',
    );
    expect(plainToSee('naïve 茶 🍵\tok')).toBe('naïve 茶 🍵\tok');
    const long = plainToSee(`start${'x'.repeat(100_000)}end`);
    expect(long).toMatch(/^\[60,008 characters from the middle aren't shown]\nstart/);
    expect(long.endsWith('end')).toBe(true);
  });
  it('tells commands apart exactly', () => {
    const key = (command: string) => about({ kind: 'run', command }).key;
    expect(key('git status')).not.toBe(key('git status && git push'));
  });
});

it('makes a short title', () => {
  expect(titleFrom('## Fix the timer\nmore')).toBe('Fix the timer');
  expect(titleFrom('', ['src/lib/steep.ts'])).toBe('About steep.ts');
  const long = titleFrom(
    'Please have a look at the whole tea shelf and make every single row easier to read',
  );
  expect(long.length).toBeLessThanOrEqual(65);
  expect(long.endsWith('…')).toBe(true);
});
