/** The names debuggers give to files. */
import path from 'node:path';

/**
 * The way the system itself writes a path. On Windows some write `c:/tea/main.rb`, and as text that isn't
 * the `C:\\tea\\main.rb` everything else here says.
 */
export function ownPath(file: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32' || !/^[a-z]:[\\/]/i.test(file)) return file;
  return path.win32.normalize(file[0]?.toUpperCase() + file.slice(1));
}
