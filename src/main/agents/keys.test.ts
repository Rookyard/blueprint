import { afterEach, describe, expect, test, vi } from 'vitest';
import { toText } from '../../core/platform';
import { MemoryFolder } from '../../core/platform/memory';
import { Keys, type Vault } from './keys';

const flip = (bytes: Buffer) => Buffer.from(bytes.map((b) => b ^ 0x5a));
const vault = (more: Partial<Vault> = {}): Vault => ({
  isEncryptionAvailable: () => true,
  encryptString: (text) => flip(Buffer.from(text)),
  decryptString: (bytes) => flip(bytes).toString(),
  ...more,
});
const read = async (folder: MemoryFolder) => toText((await folder.read('keys.json')) ?? new Uint8Array());
afterEach(() => vi.restoreAllMocks());

describe('keys', () => {
  test('are saved encrypted, read back after a restart, and gone when removed', async () => {
    const folder = new MemoryFolder();
    const keys = new Keys(folder, vault);
    await keys.set('a', '  sk-secret-1 \n');
    await keys.set('b', 'sk-secret-2');
    expect(await read(folder)).not.toMatch(/secret/);
    const later = new Keys(folder, vault);
    expect(await later.get('a')).toBe('sk-secret-1');
    await later.set('a', null);
    expect(await later.get('a')).toBeNull();
    expect(await later.get('b')).toBe('sk-secret-2');
    expect(Object.keys(JSON.parse(await read(folder)))).toEqual(['b']);
  });
  test.each([
    ['nothing can be encrypted', vault({ isEncryptionAvailable: () => false }), 'win32'],
    ['Linux would only scramble it', vault({ getSelectedStorageBackend: () => 'basic_text' }), 'linux'],
  ] as const)('are not saved when %s', async (_why, v, platform) => {
    const folder = new MemoryFolder();
    const keys = new Keys(folder, () => v, platform);
    await expect(keys.set('a', 'sk-secret')).rejects.toMatchObject({ code: 'no-secure-storage' });
    expect(await folder.read('keys.json')).toBeNull();
  });
  test('never show up in an error or a log, whatever the system says', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const folder = new MemoryFolder();
    await new Keys(folder, vault).set('a', 'sk-secret');
    const broken = vault({
      decryptString: () => {
        throw new Error('could not read sk-secret');
      },
    });
    const error = await new Keys(folder, () => broken).get('a').catch((e) => e);
    expect(error).toMatchObject({ code: 'locked-key' });
    expect(`${error.message} ${error.hint} ${error.cause ?? ''} ${logged.mock.calls}`).not.toContain(
      'secret',
    );
  });
  test('that are clearly not keys are turned down', async () => {
    const keys = new Keys(new MemoryFolder(), vault);
    await expect(keys.set('a', '   ')).rejects.toMatchObject({ code: 'empty-key' });
    await expect(keys.set('a', 'two words')).rejects.toMatchObject({ code: 'bad-key' });
  });
  test('names like __proto__ find nothing', async () => {
    const keys = new Keys(new MemoryFolder(), vault);
    expect(await keys.get('__proto__')).toBeNull();
    expect(await keys.get('constructor')).toBeNull();
  });
});
