import { AnimatePresence, MotionConfig } from 'motion/react';
import { useEffect } from 'react';
import { api } from '../api';
import { Home } from '../features/home';
import { Opening, shouldPlayOpening } from '../features/opening';
import { SettingsDialog } from '../features/settings/public';
import { Setup } from '../features/setup';
import { useProject } from '../state/project';
import { settingsNow, useSettings } from '../state/settings';
import { Toasts } from '../ui/Toasts';
import { UiProvider } from '../ui/UiProvider';
import { Workspace } from '../workspace/Workspace';
import { Backdrop } from './Backdrop';
import { closeSafely } from './closing';
import { useMotion } from './motion';
import { enter, usePhase } from './phase';

const next = () => {
  if (!settingsNow().setupDone) return 'setup' as const;
  return useProject.getState().current ? ('workspace' as const) : ('home' as const);
};
if (typeof window !== 'undefined') Object.assign(window, { blueprintEnter: enter });

export function App() {
  const phase = usePhase((s) => s.phase);
  const project = useProject((s) => s.current);
  const setupDone = useSettings((s) => s.setupDone);
  const { calm } = useMotion();

  useEffect(() => api.on('app:before-close', () => void closeSafely()), []);
  useEffect(() => {
    if (phase === 'opening' && !shouldPlayOpening()) enter(next());
  }, [phase]);
  useEffect(() => {
    if (phase === 'home' && project) enter('workspace');
    if (phase === 'workspace' && !project) enter('home');
    if (phase !== 'opening' && phase !== 'setup' && !setupDone) enter('setup');
  }, [phase, project, setupDone]);

  return (
    <MotionConfig reducedMotion={calm ? 'always' : 'never'}>
      <UiProvider>
        <Backdrop showing={phase !== 'workspace'}>
          <AnimatePresence mode="popLayout">
            {phase === 'opening' && <Opening key="opening" onDone={() => enter(next())} />}
            {phase === 'setup' && <Setup key="setup" onDone={() => enter('home')} />}
            {phase === 'home' && <Home key="home" />}
            {phase === 'workspace' && project && <Workspace key={`workspace-${project.id}`} />}
          </AnimatePresence>
        </Backdrop>
        <SettingsDialog />
        <Toasts />
      </UiProvider>
    </MotionConfig>
  );
}
