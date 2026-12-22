import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Emitter } from '../../core/emitter';
import { toBytes, toText } from '../../core/platform';
import { MemoryFolder } from '../../core/platform/memory';
import { defaultSettings, type Settings } from '../../shared';
import { readSettings, SettingsService } from './settings';

/** A disk that counts, can be slow and can break. */
class Disk extends MemoryFolder {
  writes = 0;
  broken = false;
  unreadable = false;
  override async read(path: string) {
    if (this.unreadable) throw new Error('EBUSY');
    return super.read(path);
  }
  override async write(path: string, bytes: Uint8Array) {
    await new Promise((resolve) => setTimeout(resolve, 2));
    if (this.broken) throw new Error('ENOSPC');
    this.writes++;
    await super.write(path, bytes);
  }
}
const saved = async (disk: Disk) => JSON.parse(toText((await disk.read('settings.json')) ?? toBytes('null')));
async function start(text?: string) {
  const disk = new Disk('data', text === undefined ? {} : { 'settings.json': text });
  const emitter = new Emitter();
  const heard: Settings[] = [];
  emitter.on('settings:changed', (s) => heard.push(s));
  const service = new SettingsService(disk, emitter);
  await service.load();
  return { disk, service, heard };
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('reading', () => {
  it('starts with the usual settings and writes nothing until something changes', async () => {
    const { disk, service } = await start();
    expect(service.now()).toEqual(defaultSettings());
    expect(disk.paths()).toEqual([]);
  });
  it.each(['', '{ "name": "Sa', '[1, 2]', 'null', '"hello"', '\u0000\u0000\u0000'])(
    'survives a damaged file: %j',
    async (text) => {
      const { disk, service } = await start(text);
      expect(service.now()).toEqual(defaultSettings());
      expect(disk.paths()).toEqual(['settings.json']);
      await service.update({ name: 'Sam' });
      expect((await saved(disk)).name).toBe('Sam');
      const aside = disk.paths().find((p) => p.startsWith('settings.json.damaged-'));
      expect(toText((await disk.read(aside ?? '')) ?? toBytes('gone'))).toBe(text);
    },
  );
  it('never writes over a file it could not read', async () => {
    const disk = new Disk('data', { 'settings.json': '{"name":"Sam"}' });
    disk.unreadable = true;
    const service = new SettingsService(disk, new Emitter());
    await service.load();
    disk.unreadable = false;
    await service.update({ appearance: { theme: 'night' } });
    const aside = disk.paths().find((p) => p.startsWith('settings.json.damaged-'));
    expect(toText((await disk.read(aside ?? '')) ?? toBytes(''))).toBe('{"name":"Sam"}');
  });
  it('drops only the values that make no sense', () => {
    const settings = readSettings({
      name: 'Sam',
      appearance: { theme: 'aurora', uiScale: 9, hours: { day: '25:00', night: '22:00' }, motion: 'calm' },
      editor: 'big',
      files: { hide: ['.git', 7] },
      keys: { 'file.save': 'Ctrl+S', bad: 4 },
    });
    expect(settings.name).toBe('Sam');
    expect(settings.appearance).toEqual({
      ...defaultSettings().appearance,
      motion: 'calm',
      hours: { ...defaultSettings().appearance.hours, night: '22:00' },
    });
    expect(settings.editor).toEqual(defaultSettings().editor);
    expect(settings.files).toEqual(defaultSettings().files);
    expect(settings.keys).toEqual({ 'file.save': 'Ctrl+S' });
  });
});

describe('a file from a newer version', () => {
  const newer = JSON.stringify({
    format: 7,
    name: 'Sam',
    appearance: { theme: 'aurora', weather: 'rain' },
    garden: { flowers: true },
  });
  it('keeps what it does not know', async () => {
    const { disk, service } = await start(newer);
    expect(service.now().appearance.theme).toBe('auto');
    await service.update({ appearance: { motion: 'calm' }, editor: { fontSize: 15 } });
    const file = await saved(disk);
    expect(file.format).toBe(7);
    expect(file.garden).toEqual({ flowers: true });
    expect(file.appearance).toEqual({ theme: 'aurora', weather: 'rain', motion: 'calm' });
    expect(file.editor).toEqual({ fontSize: 15 });
  });
  it('keeps it through a reset too, except for the settings that were reset', async () => {
    const { disk, service } = await start(newer);
    await service.reset('appearance');
    const file = await saved(disk);
    expect(file.appearance.theme).toBe('auto');
    expect(file.appearance.weather).toBe('rain');
    expect(file.garden).toEqual({ flowers: true });
  });
});

describe('changing', () => {
  it('merges, tells everyone and refuses what does not fit', async () => {
    const { service, heard } = await start();
    await service.update({ appearance: { hours: { night: '22:15' } } });
    expect(service.now().appearance.hours).toEqual({
      ...defaultSettings().appearance.hours,
      night: '22:15',
    });
    expect(heard).toHaveLength(1);
    await expect(service.update({ appearance: { uiScale: 40 } })).rejects.toMatchObject({
      code: 'bad-setting',
    });
    expect(service.now().appearance.uiScale).toBe(1);
    expect(heard).toHaveLength(1);
  });
  it('saves the tidied value, not what was typed', async () => {
    const { disk, service } = await start();
    await service.update({ name: '  Sam ' });
    expect((await saved(disk)).name).toBe('Sam');
  });
  it('replaces lists instead of mixing them', async () => {
    const { service } = await start();
    await service.update({ files: { hide: ['dist'] } });
    expect(service.now().files.hide).toEqual(['dist']);
  });
  it('turns a hundred quick changes into a few writes, and the last one wins', async () => {
    const { disk, service, heard } = await start();
    const answers = await Promise.all(
      Array.from({ length: 100 }, (_, i) => service.update({ editor: { fontSize: 10 + (i % 18) } })),
    );
    expect(heard).toHaveLength(100);
    expect(disk.writes).toBeLessThan(5);
    const last = 10 + (99 % 18);
    expect((await saved(disk)).editor.fontSize).toBe(last);
    expect(answers.at(0)?.editor.fontSize).toBe(last);
  });
  it('says so when the disk is full, keeps the change for now and saves it next time', async () => {
    const { disk, service } = await start();
    disk.broken = true;
    await expect(service.update({ name: 'Sam' })).rejects.toMatchObject({ code: 'not-saved' });
    expect(service.now().name).toBe('Sam');
    disk.broken = false;
    await service.update({ home: { greetings: false } });
    expect(await saved(disk)).toEqual({ name: 'Sam', home: { greetings: false } });
  });
  it('ignores tricks with prototypes', async () => {
    const { service } = await start('{"__proto__":{"name":"Eve"},"name":"Sam"}');
    await service.update(JSON.parse('{"__proto__":{"polluted":true},"home":{"greetings":false}}'));
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    expect(service.now().name).toBe('Sam');
  });
});

describe('reset', () => {
  it('puts one section back and leaves the rest', async () => {
    const { service } = await start();
    await service.update({ name: 'Sam', editor: { fontSize: 20 }, home: { greetings: false } });
    await service.reset('editor');
    expect(service.now().editor).toEqual(defaultSettings().editor);
    expect(service.now().home.greetings).toBe(false);
  });
  it('forgets changed shortcuts, on disk too', async () => {
    const { disk, service } = await start();
    await service.update({ keys: { 'file.save': 'Ctrl+K', 'view.zoom': null } });
    await service.reset('keys');
    expect(service.now().keys).toEqual({});
    expect((await saved(disk)).keys).toEqual({});
  });
  it('keeps the name when everything goes back', async () => {
    const { service } = await start();
    await service.update({ name: 'Sam', setupDone: true, editor: { fontSize: 20 } });
    await service.reset();
    expect(service.now()).toEqual({ ...defaultSettings(), name: 'Sam', setupDone: true });
  });
});
