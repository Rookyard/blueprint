import { expect, it } from 'vitest';
import { type Place, testFeed, wayToUpdate } from './way';

const place = (change: Partial<Place> & { files?: string[] }): Place => ({
  platform: 'win32',
  packaged: true,
  program: 'C:\\Users\\Sam\\Programs\\Blueprint\\Blueprint.exe',
  resources: 'C:\\Users\\Sam\\Programs\\Blueprint\\resources',
  exists: (file) =>
    (
      change.files ?? ['Uninstall Blueprint.exe', 'resources\\app-update.yml', 'Resources/app-update.yml']
    ).some((end) => file.endsWith(end)),
  signature: async () => '',
  ...change,
});
const mac = (signature: string, program = '/Applications/Blueprint.app/Contents/MacOS/Blueprint') =>
  place({
    platform: 'darwin',
    program,
    resources: '/Applications/Blueprint.app/Contents/Resources',
    signature: async (bundle) => (bundle.endsWith('/Blueprint.app') ? signature : ''),
  });
const signed = 'Authority=Developer ID Application: Someone (AB12CD34EF)\nTeamIdentifier=AB12CD34EF\n';

it('updates a copy that was installed, and leaves one from the zip to the person', async () => {
  expect(await wayToUpdate(place({}))).toBe('itself');
  expect(await wayToUpdate(place({ files: ['resources\\app-update.yml'] }))).toBe('by-hand');
});
it('does nothing in a build from source, or in one that does not say where it came from', async () => {
  expect(await wayToUpdate(place({ packaged: false }))).toBe('not-here');
  expect(await wayToUpdate(place({ files: ['Uninstall Blueprint.exe'] }))).toBe('not-here');
  expect(await wayToUpdate(place({ platform: 'linux', resources: '/opt/Resources' }))).toBe('not-here');
});
it('starts updating on a Mac the day the app is signed', async () => {
  expect(await wayToUpdate(mac('Signature=adhoc\nTeamIdentifier=not set\n'))).toBe('by-hand');
  expect(await wayToUpdate(mac(signed))).toBe('itself');
  expect(await wayToUpdate(mac(signed, '/Volumes/Blueprint/Blueprint.app/Contents/MacOS/Blueprint'))).toBe(
    'by-hand',
  );
});
it('takes versions from an address in the environment only when that is this computer', () => {
  expect(testFeed('http://127.0.0.1:8123/feed')).toBe('http://127.0.0.1:8123/feed');
  for (const other of [
    undefined,
    '',
    'nonsense',
    'https://127.0.0.1/',
    'http://localhost:1/',
    'http://127.0.0.1.example.com/',
    'http://127.0.0.1@example.com/',
    'http://evil@127.0.0.1/',
    'file:///tmp/feed',
  ])
    expect(testFeed(other), other).toBeNull();
});
