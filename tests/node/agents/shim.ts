/**
 * Pretend programs, installed the way real ones are: a script with a first line on Linux, and on
 * Windows the small `.cmd` file that npm writes, next to the folder it points into.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const windows = process.platform === 'win32';

const npmShim = (name: string) =>
  [
    '@ECHO off',
    'GOTO start',
    ':find_dp0',
    'SET dp0=%~dp0',
    'EXIT /b',
    ':start',
    'SETLOCAL',
    'CALL :find_dp0',
    '',
    'IF EXIST "%dp0%\\node.exe" (',
    '  SET "_prog=%dp0%\\node.exe"',
    ') ELSE (',
    '  SET "_prog=node"',
    '  SET PATHEXT=%PATHEXT:;.JS;=;%',
    ')',
    '',
    `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\${name}\\cli.mjs" %*`,
    '',
  ].join('\r\n');

/** Puts a program called `name` in `folder` that runs `code`, a module in plain JavaScript. */
export async function installCode(folder: string, name: string, code: string): Promise<string> {
  const own = path.join(folder, 'node_modules', name);
  await mkdir(own, { recursive: true });
  await writeFile(path.join(own, 'cli.mjs'), code);
  const file = path.join(folder, windows ? `${name}.cmd` : name);
  const script = path.join(own, 'cli.mjs');
  await writeFile(
    file,
    windows ? npmShim(name) : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`,
    {
      mode: 0o755,
    },
  );
  return file;
}
/** Puts a program called `name` in `folder` that is one of the pretend ones here. */
export const installFake = (folder: string, name: string, script: string): Promise<string> =>
  installCode(folder, name, `import ${JSON.stringify(pathToFileURL(script).href)};\n`);
