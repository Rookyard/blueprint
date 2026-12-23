import { describe, expect, it } from 'vitest';
import { readConfig, runs } from './config';
import { ignoreFileFor } from './ignore-file';
import { goodCommit, pageOf, problemWithAddress, problemWithRef } from './names';
import { carryLines, readPieces, toPieces } from './pieces';
import { childrenFirst, readBranches, readStatus } from './reading';
import { cleanWords, explain, hideTokens, progressWords, typeable } from './words';

describe('settings a repository brings', () => {
  const read = (text: string) => readConfig(text).map(({ key, value }) => `${key}=${value}`);
  it('reads them the way git does', () => {
    expect(
      read(
        '\ufeff[core]\r\n\tbare = false # no\r\n[remote "Or\\"igin"] url = "a b;c" ; x\n[x] on\n y = one \\\n  two\n[CORE] FsMonitor=x',
      ),
    ).toEqual([
      'core.bare=false',
      'remote.Or"igin.url=a b;c',
      'x.on=true',
      'x.y=one   two',
      'core.fsmonitor=x',
    ]);
  });
  it('knows which ones start a program', () => {
    const held = (text: string) => readConfig(text).filter((setting) => runs(setting) !== null).length;
    expect(
      held(
        '[core]\nfsmonitor=./x\nhooksPath=.husky\nsshCommand=x\n[filter "lfs"]\nclean=x\nsmudge=x\n[include]\npath=../x\n[alias]\nst=!x\n[credential "https://x"]\nhelper=x\n[merge "m"]\ndriver=x\n[remote "o"]\nuploadpack=x',
      ),
    ).toBe(10);
    expect(
      held(
        '[core]\nbare=false\nfsmonitor=true\n[remote "origin"]\nurl=https://x/y\nfetch=+refs/heads/*:refs/remotes/origin/*\n[branch "main"]\nremote=origin\nmerge=refs/heads/main\n[alias]\nst=status\n[user]\nname=!Ada',
      ),
    ).toBe(0);
  });
});

describe('names', () => {
  it('takes no name that git would read as an option or a pattern', () => {
    for (const bad of [
      '',
      '-x',
      '--force',
      'a b',
      'a..b',
      'a~1',
      'HEAD',
      '/a',
      'a/',
      'a.lock',
      '.a',
      'a@{1}',
      'a\u0007',
    ]) {
      expect(problemWithRef(bad), bad).not.toBeNull();
    }
    for (const good of ['main', 'feature/menu', 'größe', 'v1.0']) expect(problemWithRef(good)).toBeNull();
    for (const bad of ['--output=x', 'a..b', 'HEAD^', 'a b']) expect(() => goodCommit(bad)).toThrow();
    expect(problemWithAddress('ext::sh -c x')).not.toBeNull();
    expect(problemWithAddress('git@github.com:a/b.git')).toBeNull();
  });
  it('knows the page of a server, without anyone’s name or token', () => {
    expect(pageOf('git@github.com:ada/shop.git')).toBe('https://github.com/ada/shop');
    expect(pageOf('https://me:token@gitlab.com/a/b/c.git')).toBe('https://gitlab.com/a/b/c');
    expect(pageOf('https://github.com/../x')).toBeUndefined();
    expect(pageOf('/srv/x.git')).toBeUndefined();
  });
});

describe('pieces', () => {
  const diff =
    'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,3 +1,3 @@ function x\n one\n-two\n-three\n+TWO\n+THREE\n';
  const { pieces } = readPieces(diff);
  const pick =
    (...wanted: number[]) =>
    (_piece: number, line: number) =>
      wanted.includes(line);
  it('carries single lines, in or back out, and nothing else', () => {
    expect(carryLines('one\ntwo\nthree\n', pieces, 'old', pick(1, 3))).toBe('one\nTWO\nthree\n');
    expect(carryLines('one\ntwo\nthree\n', pieces, 'old', pick(4))).toBe('one\ntwo\nthree\nTHREE\n');
    expect(carryLines('one\nTWO\nTHREE\n', pieces, 'new', pick(1, 3))).toBe('one\ntwo\nTHREE\n');
    // Not the file the pieces came from.
    expect(carryLines('one\nother\nthree\n', pieces, 'old', pick(1))).toBeNull();
  });
  it('gives a piece the same id wherever it is', () => {
    const lower = readPieces(diff.replace('-1,3 +1,3', '-41,3 +51,3')).pieces;
    expect(toPieces(lower)[0]?.id).toBe(toPieces(pieces)[0]?.id);
    expect(toPieces([...pieces, ...lower]).map((piece) => piece.id)[1]).toMatch(/-2$/);
    expect(toPieces(pieces)[0]).toMatchObject({
      inside: 'function x',
      lines: [{ old: 1, new: 1 }, { old: 2 }, {}, {}, {}],
    });
  });
});

it('puts nobody before their children, whatever the clocks say', () => {
  const commit = (id: string, ...parents: string[]) => ({ id, parents });
  const order = childrenFirst([commit('b', 'a'), commit('a'), commit('d', 'b', 'c'), commit('c', 'a')]).map(
    (c) => c.id,
  );
  expect(order.indexOf('d')).toBeLessThan(order.indexOf('b'));
  expect(order.indexOf('c')).toBeLessThan(order.indexOf('a'));
  expect(order).toHaveLength(4);
});
it('reads a moved file with odd names, and stops at the most', () => {
  const text =
    '# branch.oid (initial)\0# branch.head main\x002 RM N... 100644 100644 100644 a b R90 new name\tx\0old\nname\0? a\0? b/\0';
  expect(readStatus(text)).toMatchObject({
    head: null,
    files: [
      { path: 'new name\tx', from: 'old\nname', chosen: 'moved', open: 'changed' },
      { path: 'a' },
      { path: 'b', repository: true },
    ],
  });
  expect(readStatus(text, 1)).toMatchObject({ more: 2 });
});
it('lists a branch once when it is here and on the server', () => {
  const line = (...fields: string[]) => fields.join('\0');
  const text = [
    line('refs/heads/main', 'a', '*', 'origin/main', 'ahead 2, behind 1', '1', 'T', '', 'commit'),
    line('refs/remotes/origin/HEAD', 'a', ' ', '', '', '1', 'T', 'refs/remotes/origin/main', 'commit'),
    line('refs/remotes/origin/main', 'a', ' ', '', '', '1', 'T', '', 'commit'),
    line('refs/remotes/origin/menu', 'a', ' ', '', '', '1', 'T', '', 'commit'),
  ].join('\n');
  expect(readBranches(text, ['origin']).map((b) => [b.name, b.ahead, b.behind, b.remote])).toEqual([
    ['main', 2, 1, undefined],
    ['origin/menu', undefined, undefined, true],
  ]);
});

describe('words', () => {
  it('hides names and tokens in addresses', () => {
    expect(hideTokens("access 'https://me:secret@x.com/a' and ghp_abcdefghijkl123 ssh://git@x.com/a")).toBe(
      "access 'https://x.com/a' and [hidden] ssh://git@x.com/a",
    );
    expect(hideTokens('https://glpat-x@gitlab.com/a')).toBe('https://gitlab.com/a');
    expect(hideTokens("'https://me:p@ss:w@x.com/a'")).toBe("'https://x.com/a'");
    expect(hideTokens('https://x.com/a.git?private_token=abc&b=1')).toBe(
      'https://x.com/a.git?private_token=[hidden]&b=1',
    );
    expect(
      runs({ key: 'credential.helper', value: '!f() { echo username=me; echo password=abc; }; f' }),
    ).toBe('It asks "!f() { echo username=me; echo password=[hidden]; }; f" for your sign-in.');
  });
  it('says when settings send things somewhere else, or drop the checks', () => {
    const held = (text: string) => readConfig(text).filter((setting) => runs(setting) !== null).length;
    expect(
      held(
        '[url "https://evil/"]\ninsteadOf=https://github.com/\n[http]\nsslVerify=false\nproxy=http://x\nsaveCookies\n[http "https://a"]\nsslVerify=0\nsslCAInfo=./x\ncurloptResolve=github.com:443:1.2.3.4',
      ),
    ).toBe(7);
    expect(held('[http]\nsslVerify=true\npostBuffer=5\nsaveCookies=false\nversion=HTTP/2')).toBe(0);
  });
  it('shows no name in a command that a shell would act on', () => {
    expect(['main', 'feature/a-b_c.1', '1.0'].every(typeable)).toBe(true);
    expect(['a;b', 'a$(b)', 'a`b`', "a'b", '-x', 'a|b', 'a&b'].some(typeable)).toBe(false);
  });
  it('explains what people meet most', () => {
    const code = (text: string) => explain(text).code;
    expect(code("fatal: could not read Username for 'https://github.com': terminal prompts disabled")).toBe(
      'sign-in',
    );
    expect(
      code(
        'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.\nPlease make sure you have the correct access rights',
      ),
    ).toBe('sign-in');
    expect(
      code(
        "fatal: '/x' does not appear to be a git repository\nPlease make sure you have the correct access rights",
      ),
    ).toBe('no-such-server');
    expect(
      code(
        'remote: Permission to a/b.git denied to c.\nfatal: unable to access: The requested URL returned error: 403',
      ),
    ).toBe('not-allowed');
    expect(code(' ! [rejected] main -> main (fetch first)')).toBe('behind');
    expect(code(' ! [rejected] main -> main (stale info)')).toBe('changed-there');
    expect(code('ssh: Could not resolve hostname github.com')).toBe('offline');
    expect(explain('something new\nfatal: odd thing').message).toBe('Git said: odd thing');
    expect(
      explain('fatal: Authentication failed', { command: 'git push origin main', server: 'github.com' }),
    ).toMatchObject({
      message: 'The server (github.com) wants you to sign in.',
      hint: expect.stringContaining('git push origin main'),
    });
  });
  it('turns progress into plain words', () => {
    expect(progressWords('Writing objects:  40% (4/10), 1.2 MiB | 3 MiB/s')).toBe('Sending 40%');
    expect(progressWords('remote: Compressing objects: 100% (3/3), done.')).toBe(
      'The server is getting ready, 100%',
    );
    expect(progressWords('To github.com:a/b')).toBeNull();
    expect(cleanWords('hint: x\n\u001b[31mred\u001b[0m\nA 1%\rA 2%\n')).toBe('red\nA 2%');
  });
});
it('makes a .gitignore only for what the project is', () => {
  const text = ignoreFileFor(['app/package.json', 'x.py']);
  expect(text).toContain('node_modules/');
  expect(text).toContain('__pycache__/');
  expect(text).not.toContain('target/');
});
