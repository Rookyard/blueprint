/** Every driver against a debugger that only pretends, so this runs on every computer. */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cppDriverWith } from '../../../../src/main/debug/dap/cpp';
import { csharpDriverWith } from '../../../../src/main/debug/dap/csharp';
import { goDriverWith } from '../../../../src/main/debug/dap/go';
import type { NativeHome } from '../../../../src/main/debug/dap/native-home';
import { rubyDriverWith } from '../../../../src/main/debug/dap/ruby';
import { rustDriverWith } from '../../../../src/main/debug/dap/rust';
import { swiftDriverWith, zigDriverWith } from '../../../../src/main/debug/dap/zig-swift';
import type { DebugDriver } from '../../../../src/main/debug/driver';
import { local, makeProject, watch } from './world';

const PRETEND = fileURLToPath(new URL('./pretend.mjs', import.meta.url));
const node = process.execPath;
const windows = process.platform === 'win32';
/** Programs that lie in a folder of their own, the way real ones do. */
async function tools(names: Record<string, string>): Promise<{ folder: string; at(name: string): string }> {
  const { root } = await makeProject({});
  const at = (name: string) => path.join(root, windows ? `${name}.cmd` : name);
  for (const [name, who] of Object.entries(names)) {
    const text = windows
      ? `@"${node}" "${PRETEND}" ${who} %*\r\n`
      : `#!/bin/sh\nexec "${node}" "${PRETEND}" ${who} "$@"\n`;
    await fs.writeFile(at(name), text, { mode: 0o755 });
  }
  return { folder: root, at };
}
const native = async (names: string[]): Promise<NativeHome> => {
  const { folder } = await tools(
    Object.fromEntries(names.map((name) => [name, name === 'cargo' ? name : 'compiler'])),
  );
  return { debugger: { kind: 'lldb', file: node, args: [PRETEND, 'lldb'] }, folders: [folder] };
};

interface Case {
  driver(): Promise<DebugDriver>;
  files: Record<string, string>;
  /** Where the breakpoint is. */
  file: string;
  title: string;
  command: string;
  type?: string;
}
const CASES: Record<string, Case> = {
  Rust: {
    driver: async () => {
      const home = await native(['cargo', 'rustc']);
      return rustDriverWith(async () => home);
    },
    files: { 'Cargo.toml': '[package]\nname = "tea-shop"\n', 'src/main.rs': '\n\nfn main() {\n}\n' },
    file: 'src/main.rs',
    title: 'tea-shop',
    command: 'cargo run --bin tea-shop',
    type: 'i32',
  },
  'C++': {
    driver: async () => {
      const home = await native(['clang++']);
      return cppDriverWith(async () => home);
    },
    files: { 'main.cpp': '\n\nint main() {\n}\n' },
    file: 'main.cpp',
    title: 'main.cpp',
    command: 'c++ -g main.cpp',
  },
  Zig: {
    driver: async () => {
      const home = await native(['zig']);
      return zigDriverWith(async () => home);
    },
    files: { 'main.zig': '\n\npub fn main() void {\n}\n' },
    file: 'main.zig',
    title: 'main.zig',
    command: 'zig run main.zig',
  },
  Swift: {
    driver: async () => {
      const home = await native(['swift', 'swiftc']);
      return swiftDriverWith(async () => home);
    },
    files: { 'main.swift': '\n\nprint(1)\n' },
    file: 'main.swift',
    title: 'main.swift',
    command: 'swift main.swift',
  },
  'C#': {
    driver: async () => {
      const { folder, at } = await tools({ dotnet: 'dotnet' });
      const home = {
        dotnet: at('dotnet'),
        netcoredbg: node,
        args: [PRETEND, 'netcoredbg'],
        folders: [folder],
      };
      return csharpDriverWith(async () => home);
    },
    files: {
      'shop/Shop.csproj':
        '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType></PropertyGroup></Project>',
      'shop/Program.cs': '\n\nvar count = 3;\n',
      'lib/Lib.csproj': '<Project Sdk="Microsoft.NET.Sdk"></Project>',
    },
    file: 'shop/Program.cs',
    title: 'Shop',
    command: 'dotnet run --project shop/Shop.csproj',
  },
  Ruby: {
    driver: async () => {
      const { folder } = await tools({});
      const home = { ruby: node, rdbg: node, args: [PRETEND, 'rdbg'], folders: [folder] };
      return rubyDriverWith(async () => home);
    },
    files: { 'main.rb': '\n\nputs 1\n' },
    file: 'main.rb',
    title: 'main.rb',
    command: 'ruby main.rb',
  },
  Go: {
    driver: async () => {
      const { folder, at } = await tools({ dlv: 'dlv' });
      return goDriverWith(async () => ({ go: at('dlv'), dlv: at('dlv'), folders: [folder] }));
    },
    files: { 'go.mod': 'module tea\n', 'main.go': 'package main\n\nfunc main() {\n}\n' },
    file: 'main.go',
    title: 'go run .',
    command: 'go run .',
  },
};

describe.each(Object.entries(CASES))(
  '%s',
  (_, { driver: make, files, file, title, command, type = 'int' }) => {
    it('builds, stops, shows values, steps around libraries and ends', async () => {
      const driver = await make();
      const project = await makeProject(files);
      const found = await driver.find(project);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ title, command, language: driver.language });
      expect(found[0]?.needs).toBeUndefined();
      const target = await driver.forFile(project, file);
      expect(target).toMatchObject({ id: found[0]?.id, path: file });

      const seen = await watch(driver, project, target, {
        breakpoints: { [file]: [{ id: 'third', line: 3 }] },
      });
      const { session } = seen;
      expect(await seen.pause()).toMatchObject({ why: 'breakpoint', breakpointId: 'third' });
      const full = path.join(project.root, file);
      expect((await session.stack())[0]).toMatchObject({ file: full, line: 3, name: 'main' });
      const { by, frameId } = await local(session);
      expect(by('count')).toMatchObject({ value: '3', type, ref: null });
      expect(await session.evaluate('count', { frameId, look: true })).toMatchObject({ value: '3' });
      await expect(session.evaluate('drop(all)', { frameId, look: true })).rejects.toMatchObject({
        code: driver.language === 'go' ? 'threw' : 'may-change',
      });
      await session.step('into');
      expect(await seen.pause()).toMatchObject({ why: 'step' });
      expect((await session.stack())[0]).toMatchObject({ file: full, line: 4 });
      await session.goOn();
      expect(await seen.end()).toBe(0);
      expect(seen.lines).toContainEqual({ kind: 'output', text: 'hello from the program' });
      expect(seen.text('problem')).toBe('');
    });

    it('is stopped while it stands still', async () => {
      const driver = await make();
      const project = await makeProject(files);
      const seen = await watch(driver, project, await driver.forFile(project, file), {
        breakpoints: { [file]: [{ id: 'third', line: 3 }] },
      });
      await seen.pause();
      await seen.session.stop();
      expect(await seen.end()).toBeNull();
    });
  },
);

it('says why it is still running when a pause can only come later', async () => {
  const { driver: make, files, file } = CASES.Ruby as Case;
  const driver = await make();
  const project = await makeProject(files);
  const seen = await watch(driver, project, await driver.forFile(project, file), {
    input: { args: ['waits'] },
  });
  await seen.said('hello');
  await seen.session.pause();
  expect(await seen.said('next line')).toMatchObject({ kind: 'app' });
  expect(await seen.pause()).toMatchObject({ why: 'pause' });
});

describe('Programs built for the computer itself', () => {
  it.each(['Rust', 'C++', 'Swift'])(
    '%s stops at the start of its own code, not in what starts it',
    async (name) => {
      const { driver: make, files, file } = CASES[name] as Case;
      const driver = await make();
      const project = await makeProject(files);
      const seen = await watch(driver, project, await driver.forFile(project, file), {
        input: { stopAtStart: true },
        breakpoints: { [file]: [{ id: 'third', line: 3 }] },
      });
      expect(await seen.pause()).toMatchObject({ why: 'start' });
      expect((await seen.session.stack())[0]).toMatchObject({
        file: path.join(project.root, file),
        line: 2,
        system: false,
      });
    },
  );
  it.each([
    ['C++', 'clang++'],
    ['Swift', 'swiftc'],
  ])('%s on a Mac is told where the headers are', async (name, compiler) => {
    const home = { ...(await native([compiler, 'swift'])), headers: '/Developer/SDKs/MacOSX.sdk' };
    const driver = (name === 'Swift' ? swiftDriverWith : cppDriverWith)(async () => home);
    const { files, file } = CASES[name] as Case;
    const project = await makeProject(files);
    const start = async (env: Record<string, string>) => {
      const target = await driver.forFile(project, file);
      const seen = await watch(driver, project, target, { input: { env } });
      await seen.end();
      return seen.text();
    };
    expect(await start({})).toContain('headers from /Developer/SDKs/MacOSX.sdk');
    // The person's own word counts more.
    expect(await start({ SDKROOT: '/mine' })).toContain('headers from /mine');
  });
});

describe('Without a debugger', () => {
  it('names it, and how to get it', async () => {
    const { folder } = await tools({ cargo: 'cargo', dotnet: 'dotnet' });
    const none: NativeHome = { debugger: null, folders: [folder] };
    const rust = await makeProject(CASES.Rust?.files ?? {});
    const [target] = await rustDriverWith(async () => none).find(rust);
    expect(target?.needs).toMatchObject({
      what: expect.stringMatching(/LLDB|Xcode/),
      fix: expect.any(String),
    });
    await expect(
      watch(
        rustDriverWith(async () => none),
        rust,
        target ?? null,
      ),
    ).rejects.toMatchObject({ code: 'needs' });
    const ruby = rubyDriverWith(async () => ({ ruby: node, rdbg: null, folders: [folder] }));
    expect((await ruby.find(await makeProject({ 'main.rb': '' })))[0]?.needs).toEqual({
      what: "Ruby's debugger",
      fix: 'gem install debug',
    });
  });
});
