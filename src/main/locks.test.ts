import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { isPackaged: true }, protocol: {}, session: {} }));
const { serve, startPage } = await import('./locks');

let folder: string;
let root: string;
beforeAll(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'blueprint-locks-'));
  root = path.join(folder, 'renderer');
  await mkdir(path.join(root, 'assets'), { recursive: true });
  await writeFile(path.join(root, 'index.html'), '<!doctype html>');
  await writeFile(path.join(root, 'assets/a b.js'), 'export {}');
  await writeFile(path.join(folder, 'secret.txt'), 'secret');
  await mkdir(path.join(folder, 'renderer-evil'));
  await writeFile(path.join(folder, 'renderer-evil/x.js'), 'secret');
});
afterAll(() => rm(folder, { recursive: true, force: true }));

describe("the window's own address", () => {
  it('serves its files with the right type and the content rules', async () => {
    const page = await serve(root, 'app://window/index.html');
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
    const script = await serve(root, 'app://window/assets/a%20b.js?v=1');
    expect(script.headers.get('content-type')).toContain('text/javascript');
  });
  it.each([
    'app://window/../secret.txt',
    'app://window/..%2Fsecret.txt',
    'app://window/%2e%2e/secret.txt',
    'app://window/..%5Csecret.txt',
    'app://window/assets/..%2F..%2Fsecret.txt',
    'app://window/..%2Frenderer-evil%2Fx.js',
    'app://window//etc/passwd',
    'app://window/C:%5CWindows%5Cwin.ini',
    'app://window/%5C%5Cserver%5Cshare%5Cx',
    'app://window/%00',
    'app://window/%E0%A4%A',
    'app://window/',
    'app://window/assets',
    'app://elsewhere/index.html',
    'not an address',
  ])('has nothing at %s', async (address) => {
    const reply = await serve(root, address);
    expect(reply.status).toBe(404);
    expect(await reply.text()).not.toContain('secret');
  });
  it('never opens a web address in the installed app', () => {
    process.env.ELECTRON_RENDERER_URL = 'https://example.com';
    expect(startPage()).toBe('app://window/index.html');
    delete process.env.ELECTRON_RENDERER_URL;
  });
});
