import { describe, expect, it } from 'vitest';
import type { Computer } from '../../agents/find';
import { partsIn } from './cpp-targets';
import { findNative, findTool } from './native-home';

const TOOLS = '/Library/Developer/CommandLineTools';
const XCODE = '/Applications/Xcode_16.4.app/Contents/Developer';
const TOOLCHAIN = `${XCODE}/Toolchains/XcodeDefault.xctoolchain/usr/bin`;
/** `files` are programs, `folders` what's in them. */
const mac = (
  files: string[],
  folders: Record<string, string[]>,
  chosen: string | null = null,
  env = {},
): Computer => ({
  platform: 'darwin',
  home: '/Users/sam',
  env: { PATH: '/usr/bin:/bin', ...env },
  storedPaths: async () => [],
  exists: async (file) => files.includes(file),
  list: async (folder) => folders[folder] ?? [],
  follow: async (file) => (file === '/var/db/xcode_select_link' ? chosen : null),
});

describe('Compilers on a Mac', () => {
  it('knows the headers of the command line tools', async () => {
    const computer = mac(['/usr/bin/clang++', `${TOOLS}/usr/bin/clang++`, `${TOOLS}/usr/bin/lldb-dap`], {
      [`${TOOLS}/SDKs/MacOSX.sdk/usr/include`]: ['stdio.h'],
    });
    const home = await findNative(computer);
    expect(home).toMatchObject({
      debugger: { kind: 'lldb', file: `${TOOLS}/usr/bin/lldb-dap` },
      headers: `${TOOLS}/SDKs/MacOSX.sdk`,
    });
    // Not `/usr/bin/clang++`, which opens a window where the tools are missing.
    expect(await findTool(['clang++'], home, computer)).toBe(`${TOOLS}/usr/bin/clang++`);
  });
  it('goes by the Xcode that was chosen', async () => {
    const sdk = `${XCODE}/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk`;
    const folders = {
      [`${sdk}/usr/include`]: ['stdio.h'],
      [`${TOOLS}/SDKs/MacOSX.sdk/usr/include`]: ['stdio.h'],
    };
    const files = [`${TOOLCHAIN}/clang++`, `${TOOLS}/usr/bin/clang++`];
    expect(await findNative(mac(files, folders, XCODE))).toMatchObject({ headers: sdk });
    const asked = mac(files, folders, XCODE, { DEVELOPER_DIR: TOOLS });
    expect(await findNative(asked)).toMatchObject({ headers: `${TOOLS}/SDKs/MacOSX.sdk` });
  });
  it('says nothing about headers where there are none', async () => {
    expect(await findNative(mac([], {}))).not.toHaveProperty('headers');
    const linux: Computer = { ...mac([], {}), platform: 'linux' };
    expect(await findNative(linux)).not.toHaveProperty('headers');
  });
});

it('reads which parts of macOS an Objective-C file uses', () => {
  const text = `#import <Foundation/Foundation.h>
#include <stdio.h>
#import "Tea.h"
@import AppKit;
// #import <Metal/Metal.h>
#  import <Foundation/NSString.h>
`;
  expect(partsIn(text)).toEqual(['Foundation', 'AppKit']);
});
