/** Reads many files of a project to see what's in them, a few at a time and not without end. */
import type { DebugProject } from '../driver';

/** Projects have more files than this, but what people start is near the top. */
const MOST = 3000;
const AT_ONCE = 16;
/** Packages and copies of things, in case a project keeps them next to its own code. */
const NOT_OURS =
  /(^|\/)(node_modules|site-packages|__pycache__|\.?venv|env|virtualenv|\.tox|\.nox|\.git|vendor|testdata|dist|build)\//;

export const depth = (file: string) => file.split('/').length;
export const nearTop = (a: string, b: string) => depth(a) - depth(b) || a.localeCompare(b, 'en');
export const folderOf = (file: string) => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '');
export const nameOf = (file: string) => file.slice(file.lastIndexOf('/') + 1);
export const inFolder = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);

export async function skim(
  project: DebugProject,
  wanted: (file: string) => boolean,
): Promise<Map<string, string>> {
  const files = (await project.files()).filter((file) => wanted(file) && !NOT_OURS.test(file)).sort(nearTop);
  const found = new Map<string, string>();
  for (let at = 0; at < Math.min(files.length, MOST); at += AT_ONCE) {
    const some = files.slice(at, at + AT_ONCE);
    const texts = await Promise.all(some.map((file) => project.read(file).catch(() => null)));
    some.forEach((file, i) => {
      const text = texts[i];
      if (text != null) found.set(file, text);
    });
  }
  return found;
}
