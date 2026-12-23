/** Rust, built with the person's own Cargo. */

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppError, type DebugTarget, PRODUCT } from '../../../shared';
import { runOnce } from '../../agents/launch';
import type { DebugDriver, DriverStart } from '../driver';
import { type BuildKit, DOES_NOT_BUILD, placeIn, runStep } from './build';
import { type Built, NativeSession } from './native';
import { findNative, findTool, getDebugger, missing, type NativeHome } from './native-home';
import { WHICH_KIND } from './rust-enums';
import {
  commandOf,
  findRustTargets,
  idOf,
  isTests,
  type RustFound,
  type RustRun,
  runOf,
  rustFile,
  testsIn,
  whichOf,
} from './rust-targets';

const exe = process.platform === 'win32' ? '.exe' : '';

/** Rust brings what LLDB and GDB need to read its texts, lists and maps. */
async function readers(rustc: string | null, kit: BuildKit, cwd: string): Promise<Built['setUp']> {
  if (!rustc) return {};
  const asked = await runOnce({ file: rustc, args: ['--print', 'sysroot'], cwd, env: kit.env }).catch(
    () => null,
  );
  const root = asked?.output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => path.isAbsolute(line))
    .at(-1);
  if (!root) return {};
  const etc = path.join(root, 'lib', 'rustlib', 'etc');
  const has = (name: string) =>
    fs.access(path.join(etc, name)).then(
      () => true,
      () => false,
    );
  const text = (name: string) => JSON.stringify(path.join(etc, name));
  return {
    ...((await has('lldb_lookup.py')) && {
      lldb: [
        `command script import ${text('lldb_lookup.py')}`,
        // Newer ones say all of this by themselves when they're brought in.
        ...((await has('lldb_commands')) ? [`command source -s 1 ${text('lldb_commands')}`] : []),
        `script exec(${JSON.stringify(WHICH_KIND)})`,
      ],
    }),
    ...((await has('gdb_lookup.py')) && {
      gdb: [
        `python import sys; sys.path.insert(0, ${JSON.stringify(etc)}); import gdb_lookup; gdb_lookup.register_printers(gdb)`,
      ],
    }),
  };
}

interface CargoLine {
  reason?: string;
  executable?: string | null;
  target?: { name?: string; kind?: string[] };
  message?: { level?: string; rendered?: string };
}
/** Builds it with Cargo, which says itself where it put the program. */
async function build(run: RustRun, start: DriverStart, home: NativeHome, kit: BuildKit): Promise<Built> {
  const folder = path.join(start.root, run.folder);
  const [cargo, rustc] = await Promise.all([findTool(['cargo'], home), findTool(['rustc'], home)]);
  const setUp = await readers(rustc, kit, folder);
  if (run.kind === 'alone') {
    if (!rustc) throw new AppError('needs', "Rust isn't installed.");
    const temporary = await fs.mkdtemp(path.join(os.tmpdir(), `${PRODUCT.slug}-rust-`));
    const file = path.join(temporary, `program${exe}`);
    const args = ['-g', path.join(start.root, run.name), '-o', file, '--crate-name', 'program'];
    if (!(await runStep({ file: rustc, args, cwd: start.root, env: kit.env }, kit))) {
      await fs.rm(temporary, { recursive: true, force: true });
      throw DOES_NOT_BUILD();
    }
    return { file, cwd: start.root, entry: ['program::main', 'main'], setUp, temporary };
  }
  if (!cargo) throw new AppError('needs', "Rust isn't installed.");
  let program: string | null = null;
  // `cargo build` gives paths from the top of the workspace, and `cargo` itself knows where that is.
  let top = folder;
  const read = (line: string) => {
    if (!line.startsWith('{')) return;
    let told: CargoLine;
    try {
      told = JSON.parse(line);
    } catch {
      return;
    }
    const { reason, executable, message } = told;
    if (reason === 'compiler-artifact' && executable) program = executable;
    if (reason !== 'compiler-message' || !message?.rendered || !/^error/.test(message.level ?? '')) return;
    const lines = message.rendered.trimEnd().split('\n');
    const at = lines.map((one) => (/^\s*--> /.test(one) ? placeIn(one, top) : null)).find(Boolean);
    for (const [index, text] of lines.entries()) {
      const place = at && (index === 0 || /^\s*--> /.test(text)) && { file: at.file, line: at.line };
      kit.events.line({ kind: 'error', text, ...place });
    }
  };
  const located = await runOnce({
    file: cargo,
    args: ['locate-project', '--workspace', '--message-format=plain'],
    cwd: folder,
    env: kit.env,
  }).catch(() => null);
  const manifest = located?.output.split(/\r?\n/).find((line) => /Cargo\.toml$/.test(line.trim()));
  if (manifest) top = path.dirname(manifest.trim());
  const command = isTests(run) ? ['test', '--no-run'] : ['build'];
  const args = [...command, ...whichOf(run), '--message-format=json'];
  if (!(await runStep({ file: cargo, args, cwd: folder, env: kit.env, read }, kit))) throw DOES_NOT_BUILD();
  if (!program) throw new AppError('no-program', "Cargo built it, but didn't say where the program is.");
  const crate = path
    .basename(program)
    .replace(/(-[0-9a-f]{16})?(\.exe)?$/, '')
    .replaceAll('-', '_');
  return {
    file: program,
    // One test after the other, with everything they print, so steps don't jump between them.
    ...(isTests(run) && { args: [...(run.only ? [run.only] : []), '--nocapture', '--test-threads=1'] }),
    // Tests run in the folder of their package, like Cargo does it.
    cwd: isTests(run) ? folder : start.root,
    env: { CARGO_MANIFEST_DIR: folder },
    entry: start.input.stopAtStart
      ? isTests(run)
        ? await testNames(folder, run)
        : [`${crate}::main`, 'main']
      : [],
    setUp,
  };
}
/** The tests themselves, because what starts them is made by the compiler. */
async function testNames(folder: string, run: RustRun): Promise<string[]> {
  const from = run.kind === 'test' ? 'tests' : 'src';
  const files = await fs.readdir(path.join(folder, from), { recursive: true }).catch(() => [] as string[]);
  const mine = files.filter((file) =>
    run.kind === 'test'
      ? [`${run.name}.rs`, path.join(run.name, 'main.rs')].includes(file)
      : file.endsWith('.rs'),
  );
  const texts = await Promise.all(
    mine.slice(0, 500).map((file) => fs.readFile(path.join(folder, from, file), 'utf8').catch(() => '')),
  );
  return [...new Set(texts.flatMap(testsIn))].slice(0, 300);
}

const GET_RUST = process.platform === 'win32' ? { fix: 'winget install Rustlang.Rustup' } : {};
async function toTarget(found: RustFound, home: NativeHome): Promise<DebugTarget> {
  const { run, title, kind, path: file } = found;
  const command = commandOf(run);
  const tool = await findTool([run.kind === 'alone' ? 'rustc' : 'cargo'], home);
  return {
    id: idOf(run),
    language: 'rust',
    title,
    command: run.folder ? `cd ${run.folder} && ${command}` : command,
    kind,
    ...(file && { path: file }),
    ...(!tool
      ? { needs: { what: 'Rust (from rustup.rs)', ...GET_RUST } }
      : !home.debugger && { needs: getDebugger() }),
  };
}

/** Tests bring their own way to find a debugger. */
export const rustDriverWith = (look: () => Promise<NativeHome>): DebugDriver => ({
  language: 'rust',
  find: async (project) => {
    const found = await findRustTargets(project);
    if (!found.length) return [];
    const home = await look();
    return Promise.all(found.map((one) => toTarget(one, home)));
  },
  forFile: async (project, file) => {
    const found = await rustFile(project, file);
    return found && toTarget(found, await look());
  },
  start: async (start, events) => {
    const run = start.target && runOf(start.target.id);
    if (!run)
      throw new AppError(
        'nothing-to-start',
        "There's nothing here to start.",
        'Choose a program or its tests.',
      );
    const home = await look();
    if (!home.debugger) throw missing();
    const session = new NativeSession(start, events, start.target?.title ?? run.name, 'rust', {
      ...home,
      debugger: home.debugger,
    });
    await session.open((kit) => build(run, start, home, kit));
    return session;
  },
});
export const rustDriver = rustDriverWith(() => findNative());
