/** What a `CMakeLists.txt` and a `Makefile` say: which files make one program, and where headers are. */
import { folderOf, joinPath, type ProjectPath } from '../../../shared';
import type { CommonProject } from '../common';

interface Build {
  programs: Array<Set<ProjectPath>>;
  /** Folders to look for headers in. */
  headers: string[];
}
const SOURCE = /(?<![\w./+-])[\w./+-]+\.(?:c|cc|cpp|cxx|m|mm|o)\b/g;

export function buildOf(project: CommonProject): Build {
  const known = project.notes.get('c') as Build | undefined;
  if (known) return known;
  const build: Build = { programs: [], headers: [] };
  for (const [path, written] of project.configs) {
    const isCMake = /(^|\/)CMakeLists\.txt$/.test(path);
    if (!isCMake && !/(^|\/)([Mm]akefile|GNUmakefile|[^/]+\.mk)$/.test(path)) continue;
    const folder = folderOf(path);
    const text = written.replace(/#[^\n]*/g, '').replace(/\\\r?\n/g, ' ');
    const place = (name: string) =>
      joinPath(folder, name.replace(/\$[{(]\w*(SOURCE|SRC|CURRENT|PROJECT)\w*[})]\/?|^\.\//gi, '')).replace(
        /\/\.$|\/$/,
        '',
      );
    const lists = isCMake
      ? [...text.matchAll(/\b(?:add_executable|add_library|target_sources|set)\s*\(([^()]*)\)/gi)].map(
          (m) => m[1] ?? '',
        )
      : [...text.matchAll(/^[ \t]*[\w.%$(){}/-]+[ \t]*(?:[:+?]?=|:)([^\n]*)/gm)].map((m) => m[1] ?? '');
    for (const list of lists) {
      const files = new Set<ProjectPath>();
      for (const [name] of list.matchAll(SOURCE)) {
        const at = place(name);
        if (project.modules.has(at)) files.add(at);
        // `cart.o` is made of `cart.c`.
        for (const ending of name.endsWith('.o') ? ['c', 'cc', 'cpp', 'm'] : []) {
          const source = at.replace(/o$/, ending);
          if (project.modules.has(source)) files.add(source);
        }
      }
      if (files.size > 1) build.programs.push(files);
    }
    const folders = isCMake
      ? [...text.matchAll(/\b(?:target_)?include_directories\s*\(([^()]*)\)/gi)].flatMap((m) =>
          (m[1] ?? '')
            .split(/\s+/)
            .filter((name) => name && !/^(PUBLIC|PRIVATE|INTERFACE|SYSTEM|BEFORE|AFTER)$/.test(name)),
        )
      : [...text.matchAll(/(?:^|\s)-I[ \t]*([^\s]+)/g)].map((m) => m[1] ?? '');
    build.headers.push(...folders.map(place));
  }
  project.notes.set('c', build);
  return build;
}
/** Both are in the list of one program. */
export const isOneProgram = (a: ProjectPath, b: ProjectPath, project: CommonProject) =>
  buildOf(project).programs.some((files) => files.has(a) && files.has(b));
