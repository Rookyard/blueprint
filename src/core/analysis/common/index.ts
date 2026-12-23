/** Turns the description of a language into its reader. The README one folder up says how to write one. */
import type { ProjectPath } from '../../../shared';
import type { Start } from '../trees';
import { CommonProject } from './links';
import { commonParts } from './parts';
import { type CommonModule, readCommon } from './read';
import type { Spec } from './spec';

/**
 * `family`: languages that see each other's code, like C and C++, give the same word here and are
 * looked up together.
 */
export function startCommon(spec: Spec, family?: string): Start {
  const read = readCommon(spec);
  const parts = commonParts(spec);
  return (shared) => {
    const key = `common:${family ?? spec.id}`;
    const project = (shared.get(key) as CommonProject | undefined) ?? new CommonProject();
    shared.set(key, project);
    const modules = new Map<ProjectPath, CommonModule>();
    return {
      modules,
      family,
      read(path, tree) {
        const module = read(path, tree);
        return {
          module,
          keep() {
            modules.set(path, module);
            project.set(module);
          },
        };
      },
      remove(path) {
        if (modules.delete(path)) project.remove(path);
      },
      importsOf(path) {
        const module = modules.get(path);
        return module && project.importsOf(module);
      },
      links: (path) => project.links(path),
      parts,
      setConfigs: (configs) => project.setConfigs(configs),
    };
  };
}

export type { CommonProject, Place } from './links';
export type { Reader } from './read';
export { lastName, START_OF } from './read';
export * from './spec';
export { CommonSteps, NOTHING } from './steps';
