/**
 * API keys, encrypted by the system for this Windows account (DPAPI, through Electron's safeStorage).
 * A key is only ever decrypted at the moment a program or request needs it. When the system can't
 * encrypt, nothing is saved: a readable key in a file is worse than typing it again.
 */
import { z } from 'zod';
import type { Folder } from '../../core/platform';
import { AppError, isMac } from '../../shared';
import { JsonFile } from '../json-file';

export interface Vault {
  isEncryptionAvailable(): boolean;
  encryptString(text: string): Buffer;
  decryptString(bytes: Buffer): string;
  /** Linux only: `basic_text` means "not really encrypted". */
  getSelectedStorageBackend?(): string;
}

export class Keys {
  private file: JsonFile<Record<string, string>>;
  private saved: Promise<Record<string, string>> | null = null;
  constructor(
    folder: Folder,
    private vault: () => Vault,
    private platform: NodeJS.Platform = process.platform,
  ) {
    this.file = new JsonFile(folder, 'keys.json', (raw) => z.record(z.string(), z.string()).parse(raw ?? {}));
  }
  private all() {
    this.saved ??= this.file.read();
    return this.saved;
  }
  private safe(): Vault {
    const vault = this.vault();
    const readable = this.platform === 'linux' && vault.getSelectedStorageBackend?.() === 'basic_text';
    if (!vault.isEncryptionAvailable() || readable) {
      throw new AppError(
        'no-secure-storage',
        "This computer can't store the key safely, so it wasn't saved.",
        'Connect an agent with its own sign-in instead.',
      );
    }
    return vault;
  }

  async set(id: string, key: string | null): Promise<void> {
    const now = await this.all();
    if (key === null) {
      if (!Object.hasOwn(now, id)) return;
      const { [id]: _gone, ...rest } = now;
      this.saved = Promise.resolve(rest);
      return this.file.write(rest);
    }
    const clean = key.trim();
    if (!clean)
      throw new AppError('empty-key', 'That key is empty.', "Paste it again from the provider's page.");
    if (/\s/.test(clean) || clean.length > 4096) {
      throw new AppError(
        'bad-key',
        "That doesn't look like a key.",
        'A key is one long word without spaces. Copy it again.',
      );
    }
    const next = { ...now, [id]: this.safe().encryptString(clean).toString('base64') };
    this.saved = Promise.resolve(next);
    await this.file.write(next);
  }

  async get(id: string): Promise<string | null> {
    const now = await this.all();
    const locked = Object.hasOwn(now, id) ? now[id] : undefined;
    if (!locked) return null;
    try {
      return this.safe().decryptString(Buffer.from(locked, 'base64'));
    } catch (error) {
      if (error instanceof AppError) throw error;
      // Never pass the original error on: it isn't ours, so nobody knows what it quotes.
      throw new AppError(
        'locked-key',
        `The saved key can't be opened on this ${isMac ? 'Mac' : 'Windows'} account.`,
        'Add the key again in Settings.',
      );
    }
  }
}
