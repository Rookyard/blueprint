/** What a project written in Ruby can start. Only reads its files. */
import type { DebugTarget } from '../../../shared';
import type { DebugProject } from '../driver';
import { folderOf, nameOf, nearTop, skim } from './skim';

/** How something is started. It travels in the target's id, so "again" means the same thing. */
export interface RubyRun {
  /** `script` is a file, `gem` a program of a package, like `rspec`. */
  how: 'script' | 'gem';
  what: string;
  args: string[];
  /** Ruby's own switches. */
  flags: string[];
}
export interface RubyFound {
  run: RubyRun;
  title: string;
  /** What a person would type. */
  command: string;
  kind: DebugTarget['kind'];
  path?: string;
}
export const idOf = ({ how, what, args, flags }: RubyRun) =>
  `ruby:${JSON.stringify([how, what, args, flags])}`;
export function runOf(id: string): RubyRun | null {
  try {
    const [how, what, args, flags] = JSON.parse(id.slice('ruby:'.length));
    const texts = (list: unknown) => Array.isArray(list) && list.every((one) => typeof one === 'string');
    if ((how !== 'script' && how !== 'gem') || typeof what !== 'string' || /^-/.test(what)) return null;
    return texts(args) && texts(flags) ? { how, what, args, flags } : null;
  } catch {
    return null;
  }
}

const isRuby = (file: string) => file.endsWith('.rb');
const isSpec = (file: string) => file.endsWith('_spec.rb');
const isTest = (file: string) => /(^|\/)test\/.*(_test|\/test_\w+)\.rb$|_test\.rb$/.test(file);
/** `if __FILE__ == $0`: a file that says it can be started. */
const STARTS = /__FILE__\s*==\s*\$(0|PROGRAM_NAME)|\$(0|PROGRAM_NAME)\s*==\s*__FILE__/;
const FIRST = /^(main|app|run|server|cli|start)\.rb$/;

interface Kit {
  bundled: boolean;
  rails: boolean;
  files: Set<string>;
}
async function kitOf(project: DebugProject): Promise<Kit> {
  const files = new Set(await project.files());
  return {
    files,
    bundled: files.has('Gemfile'),
    rails: files.has('bin/rails') && files.has('config/application.rb'),
  };
}
function found(
  kit: Kit,
  run: Omit<RubyRun, 'flags'> & { flags?: string[] },
  more: Partial<RubyFound>,
): RubyFound {
  // `bundle exec` would start a second Ruby. This does the same in the first.
  const setUp = kit.bundled && run.what !== 'bin/rails' ? ['-rbundler/setup'] : [];
  const full: RubyRun = { ...run, flags: [...setUp, ...(run.flags ?? [])] };
  const typed = [run.how === 'script' ? 'ruby' : null, ...(run.flags ?? []), run.what, ...run.args].filter(
    Boolean,
  );
  const command = run.what === 'bin/rails' ? ['bin/rails', ...run.args].join(' ') : typed.join(' ');
  return {
    run: full,
    title: command,
    command: setUp.length ? `bundle exec ${command}` : command,
    kind: 'script',
    ...more,
  };
}
const testFile = (kit: Kit, file: string): RubyFound => {
  const title = `Tests in ${nameOf(file)}`;
  const more = { title, kind: 'test' as const, path: file };
  if (isSpec(file)) return found(kit, { how: 'gem', what: 'rspec', args: [file] }, more);
  if (kit.rails) return found(kit, { how: 'script', what: 'bin/rails', args: ['test', file] }, more);
  return found(kit, { how: 'script', what: file, args: [], flags: ['-Itest', '-Ilib'] }, more);
};
const script = (kit: Kit, file: string): RubyFound =>
  found(kit, { how: 'script', what: file, args: [] }, { title: file, kind: 'file', path: file });

export async function findRubyTargets(project: DebugProject): Promise<RubyFound[]> {
  const kit = await kitOf(project);
  const files = [...kit.files];
  if (!files.some(isRuby)) return [];
  const list: RubyFound[] = [];
  if (kit.rails) {
    list.push(found(kit, { how: 'script', what: 'bin/rails', args: ['server'] }, {}));
    if (files.some((file) => isTest(file) && !isSpec(file)))
      list.push(found(kit, { how: 'script', what: 'bin/rails', args: ['test'] }, { kind: 'test' }));
  }
  if (files.some(isSpec)) list.push(found(kit, { how: 'gem', what: 'rspec', args: [] }, { kind: 'test' }));
  const texts = await skim(project, (file) => isRuby(file) || /^(bin|exe)\/[^./]+$/.test(file));
  const scripts: RubyFound[] = [];
  const tests: RubyFound[] = [];
  for (const [file, text] of texts) {
    if (isSpec(file)) continue;
    if (isTest(file)) {
      if (!kit.rails) tests.push(testFile(kit, file));
    } else if (!isRuby(file)) {
      const own = /^#!.*\bruby\b/.test(text) && !/^bin\/(rails|rake|bundle|setup|spring|dev)$/.test(file);
      if (own) scripts.push(script(kit, file));
    } else if (STARTS.test(text) || (!folderOf(file) && FIRST.test(file))) scripts.push(script(kit, file));
  }
  const byPath = (a: RubyFound, b: RubyFound) => nearTop(a.path ?? '', b.path ?? '');
  return [...list, ...scripts.sort(byPath), ...tests.sort(byPath).slice(0, 60)];
}

export async function rubyFile(project: DebugProject, file: string): Promise<RubyFound | null> {
  if (!isRuby(file)) return null;
  const kit = await kitOf(project);
  if (isSpec(file) || isTest(file)) return testFile(kit, file);
  // The pieces of a Rails app are loaded by it, and do nothing alone.
  if (kit.rails && /^(app|config|db|lib)\//.test(file)) return null;
  return script(kit, file);
}

/**
 * Whether an error on this line is caught in the file itself. Ruby can't be asked, so this goes by how
 * people indent: a `rescue` below the line, as far to the left as something that began above it.
 */
export function isCaughtIn(text: string, line: number): boolean {
  const lines = text.split(/\r?\n/);
  const here = lines[line - 1];
  if (here === undefined) return false;
  if (/\S\s+rescue\s/.test(here)) return true;
  const depthOf = (one: string) => /^\s*/.exec(one)?.[0].length ?? 0;
  const isEmpty = (one: string) => /^\s*(#.*)?$/.test(one);
  let depth = depthOf(here);
  /** What a `rescue` does itself is caught further out, if at all. */
  let isRescue = false;
  for (let at = line - 2; at >= 0; at--) {
    const above = lines[at] as string;
    if (isEmpty(above)) continue;
    const own = depthOf(above);
    if (isRescue && own === depth && OPENS.test(above)) isRescue = false;
    if (own >= depth) continue;
    depth = own;
    isRescue = /^\s*(rescue|ensure)\b/.test(above);
    if (isRescue || !OPENS.test(above)) continue;
    for (const below of lines.slice(line)) {
      if (isEmpty(below) || depthOf(below) > depth) continue;
      if (/^\s*rescue\b/.test(below)) return true;
      break;
    }
  }
  return false;
}
const OPENS = /\b(begin|def|do)\b/;
