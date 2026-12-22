/** How this computer writes the time. The region says most of it, and Windows lets people change it. */
import { execFile } from 'node:child_process';
import path from 'node:path';

const KEY = 'HKCU\\Control Panel\\International';

/** `    sShortTime    REG_SZ    HH:mm` is 24 hours. A small `h` is 12. */
export function readHours24(output: string): boolean | undefined {
  const format = /^\s+sShortTime\s+REG_SZ\s+(.+?)\s*$/im.exec(output)?.[1];
  // Words between quotes are text: `HH'h'mm`.
  const letters = format?.replace(/'[^']*'/g, '') ?? '';
  return /H/.test(letters) ? true : /h/.test(letters) ? false : undefined;
}

let asked: Promise<boolean | undefined> | null = null;
export function hours24(): Promise<boolean | undefined> {
  if (process.platform !== 'win32') return Promise.resolve(undefined);
  asked ??= new Promise((resolve) => {
    const program = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
    execFile(program, ['query', KEY, '/v', 'sShortTime'], { windowsHide: true, timeout: 2000 }, (_, out) =>
      resolve(readHours24(out ?? '')),
    );
  });
  return asked;
}
