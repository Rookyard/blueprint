/** What every file of one `.csproj` gets without asking for it. */
import type { ProjectPath } from '../../../shared';
import { folderOf } from '../../../shared';
import type { CommonProject, Import } from '../common';

const AT_TOP = { path: [], wall: 0 };

/** `global using` in any file of the project, and `<Using Include="Shop.Core" />` in its settings. */
export function implied(from: ProjectPath, project: CommonProject): Import[] {
  let all = project.news.get('csharp') as Map<string, Import[]> | undefined;
  if (!all) {
    all = new Map();
    const folders = new Set(
      [...project.configs.keys()].filter((path) => /\.csproj$/.test(path)).map(folderOf),
    );
    const add = (folder: string, item: Import) => {
      const list = all?.get(folder);
      if (list) list.push(item);
      else all?.set(folder, [item]);
    };
    all.set('', []);
    for (const folder of folders) all.set(folder, []);
    for (const [path, text] of project.configs) {
      for (const [tag] of text.matchAll(/<Using\s[^<>]*>/g)) {
        const name = /\bInclude\s*=\s*"([\w.]+)"/.exec(tag)?.[1];
        const as = /\bAlias\s*=\s*"(\w+)"/.exec(tag)?.[1];
        if (name)
          add(folderOf(path), { scope: AT_TOP, path: name.split('.'), ...(as ? { as } : { all: true }) });
      }
    }
    for (const module of project.modules.values()) {
      const shared = module.imports.filter((item) => item.isPublic);
      if (shared.length === 0) continue;
      let folder = folderOf(module.path);
      while (folder !== '' && !folders.has(folder)) folder = folderOf(folder);
      for (const item of shared) add(folder, item);
    }
    project.news.set('csharp', all);
  }
  const found: Import[] = [];
  for (let folder = folderOf(from); ; folder = folderOf(folder)) {
    const here = all.get(folder);
    if (here) found.push(...here);
    if (folder === '') return found;
  }
}
