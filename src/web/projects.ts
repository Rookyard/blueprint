/** A recent list for pictures and tests: `?projects=6`. Opening any of them opens the practice project. */
import { isMac, type RecentProject } from '../shared';

const minute = 60_000;
const day = 24 * 60 * minute;
const list: Array<
  [name: string, folder: string, files: number, ago: number, extra?: Partial<RecentProject>]
> = [
  ['birdwatch', 'C:\\code\\birdwatch', 214, 25 * minute],
  ['Marching band', 'C:\\Users\\you\\Documents\\Marching band', 38, 3 * 60 * minute],
  ['shop-floor', 'C:\\code\\work\\shop-floor', 3120, 1.1 * day, { pinned: true }],
  ['tide', 'D:\\tide', 12, 2 * day],
  ['old portfolio', 'C:\\code\\old portfolio', 96, 9 * day, { exists: false, missing: 'folder' }],
  ['recipes', 'C:\\Users\\you\\OneDrive\\recipes', 61, 12 * day],
  ['synth', 'C:\\code\\synth', 480, 20 * day],
  [
    'the-extremely-long-name-of-a-repository',
    'C:\\code\\the-extremely-long-name-of-a-repository',
    1540,
    31 * day,
  ],
  ['lab notes', '\\\\nas\\lab\\lab notes', 7, 64 * day],
  ['zine', 'C:\\code\\zine', 29, 90 * day],
  ['router', 'E:\\router', 150, 200 * day, { exists: false, missing: 'drive' }],
  ['parser', 'C:\\code\\parser', 75, 400 * day],
];

/** The same folders, where they'd be on a Mac. */
const onMac = (root: string) =>
  root
    .replace(/^C:\\code/, '/Users/you/Projects')
    .replace(/^C:\\Users\\you/, '/Users/you')
    .replace(/^\\\\|^[A-Z]:\\/, '/Volumes/')
    .replaceAll('\\', '/');

export function madeUpProjects(count: number, now = Date.now()): RecentProject[] {
  return list
    .slice(0, Math.max(0, count))
    .map(([name, root, fileCount, ago, extra], index) => ({
      id: `made-up-${index}`,
      name,
      root: isMac ? onMac(root) : root,
      fileCount,
      lastOpenedAt: new Date(now - ago).toISOString(),
      isSample: false,
      exists: true,
      pinned: false,
      ...extra,
    }))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastOpenedAt.localeCompare(a.lastOpenedAt));
}
