/** Which copies of the app can put a new version in place by themselves. */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

/** `itself`: does it all. `by-hand`: can look, but the person has to get it. `not-here`: neither. */
export type Way = 'itself' | 'by-hand' | 'not-here';

export interface Place {
  platform: NodeJS.Platform;
  /** Built and packaged, not started from source. */
  packaged: boolean;
  /** The program that's running. */
  program: string;
  resources: string;
  exists(file: string): boolean;
  /** What `codesign` says about a Mac app. */
  signature(bundle: string): Promise<string>;
}

export async function wayToUpdate(place: Place): Promise<Way> {
  const { platform, packaged, program, resources, exists } = place;
  // The builder writes this file. It says where new versions come from.
  const join = platform === 'win32' ? path.win32 : path.posix;
  if (!packaged || !exists(join.join(resources, 'app-update.yml'))) return 'not-here';
  if (platform === 'win32') {
    // Only the installer leaves an uninstaller. A copy from the zip can sit anywhere, so it's left alone.
    const name = join.basename(program, '.exe');
    return exists(join.join(join.dirname(program), `Uninstall ${name}.exe`)) ? 'itself' : 'by-hand';
  }
  if (platform === 'darwin') {
    const bundle = program.replace(/\/Contents\/MacOS\/[^/]+$/, '');
    // Opened from the disk image, or from a hidden copy macOS made of it: nothing can be replaced there.
    if (/^\/Volumes\/|\/AppTranslocation\//.test(bundle)) return 'by-hand';
    // macOS only swaps apps that carry their maker's name. Once ours does, this starts working by itself.
    return /^TeamIdentifier=[A-Z0-9]{10}$/m.test(await place.signature(bundle)) ? 'itself' : 'by-hand';
  }
  return 'not-here';
}

export const thisPlace = (packaged: boolean): Place => ({
  platform: process.platform,
  packaged,
  program: process.execPath,
  resources: process.resourcesPath,
  exists: existsSync,
  signature: (bundle) =>
    new Promise((resolve) => {
      // It writes to the error output, also when all is well.
      execFile('/usr/bin/codesign', ['-dv', '--verbose=2', bundle], (_error, stdout, stderr) =>
        resolve(`${stdout}\n${stderr}`),
      );
    }),
});

/** Tests hand out versions from this computer. Any other address is ignored. */
export function testFeed(address: string | undefined): string | null {
  if (!address) return null;
  try {
    const url = new URL(address);
    return url.protocol === 'http:' && url.hostname === '127.0.0.1' && !url.username ? url.href : null;
  } catch {
    return null;
  }
}
