/** The real electron-updater, against a server on this computer. Only the installer isn't started. */
import { createHash } from 'node:crypto';
import { existsSync, promises as fs, readdirSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  configureRequestOptions,
  configureRequestUrl,
  type DownloadOptions,
  HttpExecutor,
} from 'builder-util-runtime';
import { type AppUpdater, NsisUpdater } from 'electron-updater';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { prepare, type Updater, windowsKind, wrap } from './updater';

vi.mock('electron', () => ({ app: {}, autoUpdater: {} }));

const NAME = 'Blueprint-Setup-1.1.0-x64.exe';
const setup = Buffer.alloc(3_000_000, 'a new version ');
const sha512 = (bytes: Buffer) => createHash('sha512').update(bytes).digest('base64');

let folder: string;
let server: http.Server;
let asked: Array<{ url: string; headers: http.IncomingHttpHeaders }>;
/** What the maker's page has. A test changes it. */
let page: Record<string, string | Buffer | ((response: http.ServerResponse) => void)>;

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'blueprint-updates-'));
  asked = [];
  page = { 'latest.yml': feed({}), [NAME]: setup };
  server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://127.0.0.1');
    asked.push({ url: pathname.slice(1), headers: request.headers });
    const answer = page[pathname.slice(1)];
    if (typeof answer === 'function') return answer(response);
    response.statusCode = answer === undefined ? 404 : 200;
    if (Buffer.isBuffer(answer)) response.setHeader('content-length', answer.length);
    response.end(answer);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await fs.rm(folder, { recursive: true, force: true });
});

function feed({ version = '1.1.0', sum = sha512(setup), size = setup.length, more = '' }) {
  return `version: ${version}
files:
  - url: ${NAME}
    sha512: ${sum}
    size: ${size}
path: ${NAME}
sha512: ${sum}
releaseNotes: |
  ## New

  - A clock
releaseDate: '2026-12-22T09:00:00.000Z'
${more}`;
}

/** electron-updater asks through Electron. This asks the same things through Node. */
class NodeHttp extends HttpExecutor<http.ClientRequest> {
  createRequest(options: object, callback: (response: http.IncomingMessage) => void) {
    return http.request(options, callback);
  }
  download(url: URL, destination: string, options: DownloadOptions) {
    return options.cancellationToken.createPromise<string>((resolve, reject, onCancel) => {
      const request = { headers: options.headers ?? undefined };
      configureRequestUrl(url, request);
      configureRequestOptions(request);
      const callback = (error: Error | null) => (error ? reject(error) : resolve(destination));
      this.doDownload(request, { destination, options, onCancel, callback, responseHandler: null }, 0);
    });
  }
}
const pending = () => path.join(folder, 'cache/blueprint-updater/pending');
const kept = () => (existsSync(pending()) ? readdirSync(pending()).sort() : []);

function installed(version = '1.0.0') {
  const { port } = server.address() as AddressInfo;
  const config = path.join(folder, 'app-update.yml');
  const install = vi.fn(() => true);
  const make = () => {
    const updater = new NsisUpdater(null, {
      version,
      name: 'Blueprint',
      isPackaged: true,
      appUpdateConfigPath: config,
      userDataPath: path.join(folder, 'data'),
      baseCachePath: path.join(folder, 'cache'),
      whenReady: async () => {},
      relaunch: () => {},
      quit: () => {},
      onQuit: () => {
        throw new Error('Only our own service decides when it goes in.');
      },
    });
    Object.assign(updater, {
      httpExecutor: new NodeHttp(),
      doInstall: install,
      // Windows on every computer, so it asks for the same file everywhere.
      _testOnlyOptions: { platform: 'win32' },
    });
    prepare(updater as AppUpdater, null);
    updater.setFeedURL({ provider: 'generic', url: `http://127.0.0.1:${port}/` });
    return windowsKind(updater);
  };
  return {
    install,
    updater: async (): Promise<Updater> => {
      await fs.writeFile(config, 'provider: github\nupdaterCacheDirName: blueprint-updater\n');
      return wrap(make);
    },
  };
}
const goOn = new AbortController().signal;

it('finds a newer version, downloads it, checks it and hands it to the installer', async () => {
  const { updater, install } = installed();
  const u = await updater();
  expect(await u.look()).toEqual({ version: '1.1.0', notes: '## New\n\n- A clock', size: setup.length });
  await u.get(() => {}, goOn);
  expect(await fs.readFile(path.join(pending(), NAME))).toEqual(setup);
  u.install(true);
  expect(install).toHaveBeenCalledWith({
    isSilent: true,
    isForceRunAfter: true,
    isAdminRightsRequired: false,
  });
});

it('tells the server nothing about who is asking', async () => {
  const u = await installed().updater();
  await u.look();
  await u.get(() => {}, goOn);
  expect(asked.map((a) => a.url)).toEqual(['latest.yml', NAME]);
  for (const { headers } of asked) {
    const { host, connection, accept, ...rest } = headers;
    expect(rest).toEqual({ 'user-agent': 'Blueprint', 'accept-language': 'en', 'cache-control': 'no-cache' });
  }
  // The number electron-updater would give this computer isn't made either.
  expect(existsSync(path.join(folder, 'data/.updaterId'))).toBe(false);
});

it('never goes back to an older version, and stays on the same one', async () => {
  expect(await (await installed('1.1.0').updater()).look()).toBeNull();
  expect(await (await installed('1.2.0').updater()).look()).toBeNull();
  // Someone trying out a test version doesn't get the older finished one either.
  expect(await (await installed('1.2.0-beta.1').updater()).look()).toBeNull();
});

it('throws away what is not exactly what was published', async () => {
  page[NAME] = Buffer.from(setup).fill('x', 1000, 1001);
  const u = await installed().updater();
  await u.look();
  await expect(u.get(() => {}, goOn)).rejects.toMatchObject({ code: 'ERR_CHECKSUM_MISMATCH' });
  expect(kept()).toEqual([]);
  // Once the right file is there, it works.
  page[NAME] = setup;
  await u.look();
  await u.get(() => {}, goOn);
  expect(kept()).toContain(NAME);
});

it('stops a server that sends more than it said', async () => {
  page['latest.yml'] = feed({ size: 1000 });
  page[NAME] = (response) => {
    const more = setInterval(() => response.write(Buffer.alloc(200_000)), 20);
    response.on('close', () => clearInterval(more));
  };
  const u = await installed().updater();
  await u.look();
  await expect(u.get(() => {}, goOn)).rejects.toThrow('ERR_TOO_MUCH');
  expect(kept().filter((name) => name.endsWith('.exe'))).toEqual([]);
});

it('stops in the middle when told to, and starts over cleanly', async () => {
  page[NAME] = (response) => {
    response.setHeader('content-length', setup.length);
    response.write(setup.subarray(0, 1_000_000));
  };
  const u = await installed().updater();
  await u.look();
  const stop = new AbortController();
  const getting = u.get(() => {}, stop.signal);
  setTimeout(() => stop.abort(), 200);
  await expect(getting).rejects.toThrow('stopped');
  page[NAME] = setup;
  await u.look();
  await u.get(() => {}, goOn);
  expect(await fs.readFile(path.join(pending(), NAME))).toEqual(setup);
});

it('cleans up after an app that was ended in the middle, and uses what had arrived whole', async () => {
  await fs.mkdir(pending(), { recursive: true });
  await fs.writeFile(path.join(pending(), 'temp-Blueprint-Setup-1.0.5-x64.exe'), 'half of something');
  const first = await installed().updater();
  await first.look();
  await first.get(() => {}, goOn);
  expect(kept().filter((name) => name.startsWith('temp-'))).toEqual([]);

  // The next start: it's all there, so nothing is downloaded twice.
  asked = [];
  const { updater, install } = installed();
  const second = await updater();
  await second.look();
  await second.get(() => {}, goOn);
  expect(asked.map((a) => a.url)).toEqual(['latest.yml']);
  second.install(false);
  expect(install).toHaveBeenCalledWith(expect.objectContaining({ isForceRunAfter: false }));
});

it('downloads again when the waiting file was changed on this computer', async () => {
  const first = await installed().updater();
  await first.look();
  await first.get(() => {}, goOn);
  await fs.writeFile(path.join(pending(), NAME), 'something else');
  const second = await installed().updater();
  await second.look();
  await second.get(() => {}, goOn);
  expect(await fs.readFile(path.join(pending(), NAME))).toEqual(setup);
});

it('refuses a version that is not a version, and a file without a checksum', async () => {
  page['latest.yml'] = feed({ version: '../../evil' });
  await expect((await installed().updater()).look()).rejects.toThrow();
  page['latest.yml'] = 'version: 1.1.0\nfiles:\n  - url: a.exe\n    size: 3\n';
  const u = await installed().updater();
  await u.look();
  await expect(u.get(() => {}, goOn)).rejects.toThrow(/checksum/);
});
