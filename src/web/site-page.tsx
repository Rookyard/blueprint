/** A pretend page with only the building site on it, for pictures of the site without the real questions. */
import { useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from '../renderer/api';
import { type Plan, Site, setDown } from '../renderer/features/new-project/site';
import { ThemeProvider } from '../renderer/styles/ThemeProvider';

let plan: Plan = {
  id: 'project one',
  name: '',
  language: null,
  baseplate: false,
  message: '',
  settled: { name: false, place: false, language: false, baseplate: false, message: false },
};
const listeners = new Set<() => void>();
const listen = (run: () => void) => {
  listeners.add(run);
  return () => listeners.delete(run);
};

function Page() {
  const now = useSyncExternalStore(listen, () => plan);
  const low = innerWidth < 1000 || innerHeight < 640;
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        display: 'grid',
        grid: low ? 'clamp(110px, 24vh, 190px) 1fr / 1fr' : '1fr / 55fr 45fr',
        background: 'var(--panel)',
      }}
    >
      <Site plan={now} />
      <div style={{ padding: '18vh 60px', color: 'var(--ink)' }}>
        <h1 style={{ fontSize: 30 }}>New project</h1>
        {Object.entries(now).map(([name, value]) => (
          <p key={name}>
            {name}: {JSON.stringify(value)}
          </p>
        ))}
      </div>
    </div>
  );
}

export function show(first: Partial<Plan> = {}) {
  plan = { ...plan, ...first };
  const box = document.createElement('div');
  document.getElementById('root')?.append(box);
  const root = createRoot(box);
  root.render(
    <ThemeProvider>
      <Page />
    </ThemeProvider>,
  );
  return {
    say(next: Partial<Omit<Plan, 'settled'>> & { settled?: Partial<Plan['settled']> }) {
      plan = { ...plan, ...next, settled: { ...plan.settled, ...next.settled } };
      for (const run of listeners) run();
    },
    /** Makes it: the project opens after so many milliseconds, or it can't be made. */
    go(opens: number, works = true) {
      const ready = new Promise<void>((done, fail) =>
        setTimeout(async () => {
          if (!works) return fail(new Error('A pretend problem'));
          await api.projects.openSample();
          root.unmount();
          done();
        }, opens),
      );
      return setDown({ plan, ready });
    },
  };
}
