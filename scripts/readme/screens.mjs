/**
 * The screenshots of the README, in docs/pictures/screens:
 *
 *   npm run readme:screens                    all of them
 *   ONLY=git,debug npm run readme:screens     only these
 *
 * The app runs in the browser preview with its practice project. Git and the debugger tell the made-up
 * story of src/web/pretend-git.ts and pretend-debug.ts, so nobody's real work is ever in a picture.
 */
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const folder = path.join(root, 'docs/pictures/screens');
const SIZE = { width: 1280, height: 800 };

export default async ({ page, shot, open }) => {
  const wait = (ms) => page.waitForTimeout(ms);
  const view = (name) =>
    page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: new RegExp(`^${name}`) });
  const box = (name) =>
    page.locator('[data-view]:visible .react-flow__node').getByText(name, { exact: true });
  const take = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    await shot(path.join(folder, `${name}.png`), { scale: 'device' });
  };
  /** Calls the app like its own screens do. */
  const call = (domain, method, ...given) =>
    page.evaluate(
      async ([file, domain, method, given]) => {
        const { api } = await import(file);
        return api[domain][method](...given);
      },
      [`/@fs${root}/src/renderer/api.ts`, domain, method, given],
    );
  const workspace = async (theme, more = {}) => {
    await page.evaluate(() => localStorage.clear());
    await open({ at: 'workspace', theme, agent: 'practice', ...more });
    await wait(1800);
  };
  /** Puts away what's on the right, so the picture is about one thing. */
  const alone = async () => {
    await page.evaluate(async (file) => {
      const { togglePanel } = await import(file);
      togglePanel('right', undefined, false);
    }, `/@fs${root}/src/renderer/workspace/store.ts`);
    await wait(700);
  };
  const run = (command) =>
    page.evaluate(
      async ([file, id]) => {
        const { commandById } = await import(file);
        await commandById(id)?.run();
      },
      [`/@fs${root}/src/renderer/workspace/registry.ts`, command],
    );
  /** Every question an agent has gets a yes, or the first answer. */
  const sayYes = async () => {
    for (const session of await call('agents', 'sessions')) {
      if (session.status !== 'asking') continue;
      for (const item of await call('agents', 'transcript', session.id)) {
        if (item.type !== 'ask' || item.answer || item.dropped) continue;
        const { id } = item.options.find((o) => o.meaning === 'allow') ?? item.options[0];
        await call('agents', 'answer', session.id, item.id, id);
      }
    }
  };
  /** The practice agent gets a request, and builds it to the end. */
  const letItBuild = async (text) => {
    const [agent] = await call('agents', 'connected');
    const { id } = await call('agents', 'start', { agentId: agent.id });
    await call('agents', 'send', id, { text });
    for (let i = 0; i < 200; i++) {
      await sayYes();
      await wait(400);
      const session = (await call('agents', 'sessions')).find((one) => one.id === id);
      if (i > 5 && session?.status === 'ready') break;
    }
    await wait(500);
  };
  const edit = async (file, change) => {
    const { text, hash } = await call('files', 'read', file);
    await call('files', 'save', { path: file, text: change(text), baseHash: hash });
    await wait(700);
  };

  // A morning at work, whenever this runs. Time goes on from there.
  await page.clock.install({ time: new Date('2026-06-05T10:12:00') });

  const pictures = {
    async home() {
      await page.clock.setSystemTime(new Date('2026-06-05T19:40:00'));
      await page.evaluate(() => localStorage.clear());
      await open({ at: 'home', theme: 'sunset', projects: '6' });
      await wait(2500);
      await take('home');
      await page.clock.setSystemTime(new Date('2026-06-05T10:12:00'));
    },
    async blueprint() {
      await workspace('day');
      await alone();
      await page.keyboard.press('Alt+1');
      await wait(700);
      await run('blueprint.fit');
      await wait(1500);
      await take('blueprint');
    },
    async notes() {
      await workspace('vellum');
      await alone();
      await letItBuild('Let me keep a favorite tea');
      await alone();
      await page.keyboard.press('Alt+1');
      await wait(1200);
      await box('Library').first().dblclick();
      await wait(1500);
      await box('favoriteTea').first().hover();
      await wait(1800);
      await take('notes');
    },
    async timeline() {
      await workspace('sunset');
      await letItBuild('Let me keep a favorite tea');
      await edit('src/data/teas.ts', (text) => text.replace('steep: 240', 'steep: 225'));
      await call('history', 'checkpoint', 'Before the guests come');
      await letItBuild('Add a second cup with a longer steep');
      await alone();
      await page.keyboard.press('Alt+2');
      await wait(900);
      await page
        .getByRole('listbox', { name: /^changes/i })
        .getByRole('option', { name: /favorite tea/ })
        .first()
        .click();
      await wait(1500);
      await take('timeline');
    },
    async git() {
      await workspace('night');
      await alone();
      await view('Git').click();
      await wait(1200);
      await page.locator('[data-view]:visible').getByText('steep.ts').first().click();
      await page.getByPlaceholder('What does this commit do?').fill("Count today's brews in the log");
      await wait(1500);
      await take('git');
    },
    async debug() {
      await workspace('cyanotype');
      await call('debug', 'setBreakpoint', { path: 'src/lib/steep.ts', line: 12 });
      await page.keyboard.press('Alt+1');
      await wait(900);
      await page.keyboard.press('F5');
      await page.getByRole('button', { name: 'Run it' }).click();
      await page.getByRole('list', { name: /^How it got here/ }).waitFor({ timeout: 15_000 });
      await wait(900);
      // The drawing on the left, and on the right the line it waits at, with values beside the code.
      await page.evaluate(async (file) => {
        const { goTo, toggleSidebar, togglePanel, useWorkspace } = await import(file);
        toggleSidebar();
        togglePanel('bottom', undefined, false);
        togglePanel('right', undefined, false);
        useWorkspace.setState({ split: 0.52 });
        const range = { start: { line: 12, column: 1 }, end: { line: 12, column: 1 } };
        goTo({ path: 'src/lib/steep.ts', range }, { beside: true, quietly: true });
      }, `/@fs${root}/src/renderer/workspace/store.ts`);
      await wait(900);
      await run('blueprint.fit');
      await wait(1500);
      await take('debug');
    },
    async swarm() {
      await workspace('carbon');
      const first = (await call('agents', 'connected'))[0].id;
      await call('agents', 'update', first, { name: 'Practice A' });
      const others = [];
      for (const [name, color] of [
        ['Practice B', 1],
        ['Practice C', 3],
      ]) {
        const { id } = await call('agents', 'connect', { kind: 'practice', auth: 'none' });
        await call('agents', 'update', id, { name, color });
        others.push(id);
      }
      const parts = [
        ['Let me keep a favorite tea', ['src/lib', 'src/components']],
        ['Add a second cup with a longer steep', ['src/App.tsx']],
        ['Fix the timer that rings twice', ['src/hooks']],
      ];
      await alone();
      await view('Agents').click();
      await call('agents', 'startSwarm', {
        goal: 'Get the tea timer ready for guests',
        workspace: 'shared',
        members: [first, ...others].map((agentId, i) => ({ agentId, brief: parts[i][0], area: parts[i][1] })),
      });
      for (let i = 0; i < 24; i++) {
        await sayYes();
        await wait(500);
      }
      await take('swarm');
    },
    async themes() {
      const names = ['Sunrise', 'Day', 'Sunset', 'Night', 'Cyanotype', 'Vellum', 'Carbon', 'High contrast'];
      const files = [];
      for (const theme of names) {
        await workspace(theme === 'High contrast' ? 'contrast' : theme.toLowerCase());
        await alone();
        await page.keyboard.press('Alt+1');
        await wait(600);
        await run('blueprint.fit');
        await wait(1200);
        files.push(
          `data:image/png;base64,${(await page.screenshot({ scale: 'device' })).toString('base64')}`,
        );
      }
      const camera = await page.context().newCDPSession(page);
      const taller = { width: SIZE.width, height: SIZE.height + 44, deviceScaleFactor: 0, mobile: false };
      await camera.send('Emulation.setDeviceMetricsOverride', taller);
      // Into the open page, because that has the typeface.
      await page.evaluate(
        (html) => {
          document.body.innerHTML = html;
        },
        stripes(names, files),
      );
      await wait(600);
      const clip = { x: 0, y: 0, width: SIZE.width, height: SIZE.height + 44 };
      await shot(path.join(folder, 'themes.png'), { scale: 'device', omitBackground: true, clip });
    },
  };

  const only = process.env.ONLY?.split(',');
  for (const [name, make] of Object.entries(pictures)) {
    if (only && !only.includes(name)) continue;
    await make().catch((error) => {
      process.exitCode = 1;
      console.error(`No picture of ${name}: ${error.message.split('\n')[0]}`);
    });
  }
};

/** One window in eight strips, each in another theme. */
function stripes(names, files) {
  const wide = SIZE.width / names.length;
  const lean = 46;
  const strip = (file, i) => {
    const [from, to] = [i * wide, (i + 1) * wide];
    const left = i ? [from + lean / 2, from - lean / 2] : [0, 0];
    const right = i < names.length - 1 ? [to + lean / 2, to - lean / 2] : [SIZE.width, SIZE.width];
    return `<img src="${file}" style="clip-path:polygon(${left[0]}px 0,${right[0]}px 0,${right[1]}px 100%,${left[1]}px 100%)">`;
  };
  return `<style>body{margin:0;overflow:hidden;background:none}
    main{position:relative;width:${SIZE.width}px;height:${SIZE.height}px;border-radius:10px;overflow:hidden}
    img{position:absolute;inset:0;width:100%;height:100%}
    p{display:grid;grid-template-columns:repeat(${names.length},1fr);margin:0;width:${SIZE.width - lean}px;text-align:center;
      font:600 19px/44px 'Recursive Variable',sans-serif;color:#768390}</style>
    <main>${files.map(strip).join('')}</main><p>${names.map((name) => `<span>${name}</span>`).join('')}</p>`;
}
