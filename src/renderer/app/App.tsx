import { AnimatePresence, MotionConfig } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppError, PRODUCT } from '../../shared';
import { api } from '../api';
import { Home } from '../features/home';
import { NewProjectPage, useMakingProject } from '../features/new-project/public';
import { Opening, shouldPlayOpening } from '../features/opening';
import { SettingsDialog } from '../features/settings/public';
import { Setup } from '../features/setup';
import { useProject } from '../state/project';
import { settingsNow, useSettings } from '../state/settings';
import { useTheme } from '../styles/ThemeProvider';
import { Toasts, toastError } from '../ui/Toasts';
import { UiProvider } from '../ui/UiProvider';
import { CommandBox } from '../workspace/CommandBox';
import { registerFrameCommands } from '../workspace/commands';
import { startFileList } from '../workspace/file-list';
import { startKeys, worksAtHome } from '../workspace/keys';
import { useTheRest } from '../workspace/later';
import type { Command } from '../workspace/registry';
import { startRemembering } from '../workspace/remember';
import { Safe } from '../workspace/Safe';
import { Workspace } from '../workspace/Workspace';
import { Backdrop } from './Backdrop';
import { closeSafely } from './closing';
import { startMenuBar } from './menu-bar';
import { useMotion } from './motion';
import { enter, usePhase } from './phase';

const next = () => {
  if (!settingsNow().setupDone) return 'setup' as const;
  return useProject.getState().current ? ('workspace' as const) : ('home' as const);
};
if (typeof window !== 'undefined') Object.assign(window, { blueprintEnter: enter });

/** Everything that listens for as long as the app runs. */
function useStartup() {
  useEffect(() => {
    registerFrameCommands();
    const allowed = (command: Command) => usePhase.getState().phase === 'workspace' || worksAtHome(command);
    const stops = [
      startRemembering(),
      startFileList(),
      startKeys(allowed),
      startMenuBar(allowed),
      api.on('app:before-close', () => void closeSafely()),
      api.on('projects:trouble', (e) => toastError(new AppError(e.code, e.message, e.hint))),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, []);
}
/**
 * The native window buttons sit on the sky in every room but the workspace. Their colors come from
 * the theme (`ThemeProvider` sends those), their height follows the interface scale.
 */
function useTitleBar(onSky: boolean, onPanel: boolean) {
  const { theme } = useTheme();
  const scale = useSettings((s) => s.appearance.uiScale);
  const colors = useRef(theme.colors);
  colors.current = theme.colors;
  useEffect(() => {
    const { frame, frameInk, panel, ink } = colors.current;
    const height = Math.round(40 * scale);
    const bar = onPanel ? { background: panel, symbols: ink } : { background: frame, symbols: frameInk };
    void api.app.setTitleBar({ ...bar, height, seeThrough: onSky && !onPanel }).catch(() => {});
  }, [scale, onSky, onPanel]);
}

export function App() {
  const phase = usePhase((s) => s.phase);
  const leaving = usePhase((s) => s.leaving);
  const project = useProject((s) => s.current);
  const setupDone = useSettings((s) => s.setupDone);
  const { calm } = useMotion();
  /** The workspace covers the whole window, so the sky behind it can rest. */
  const [covered, setCovered] = useState(false);
  const arrived = useCallback(() => {
    setCovered(true);
    usePhase.setState({ covered: true });
  }, []);

  useStartup();
  useTheRest(phase !== 'opening');
  useTitleBar(phase !== 'workspace' || !covered, useMakingProject());
  useEffect(() => {
    if (phase === 'opening' && !shouldPlayOpening()) enter(next());
  }, [phase]);
  useEffect(() => {
    if (phase === 'home' && project && project.id !== leaving) enter('workspace');
    if (phase === 'workspace' && !project) enter('home');
    if (phase !== 'opening' && phase !== 'setup' && !setupDone) enter('setup');
  }, [phase, project, leaving, setupDone]);
  useEffect(() => {
    if (phase !== 'workspace') setCovered(false);
    document.title = phase === 'workspace' && project ? `${project.name} - ${PRODUCT.name}` : PRODUCT.name;
  }, [phase, project]);

  return (
    <MotionConfig reducedMotion={calm ? 'always' : 'never'}>
      <UiProvider>
        <Safe name={PRODUCT.name}>
          <Backdrop showing={phase !== 'workspace' || !covered}>
            <AnimatePresence mode="sync">
              {phase === 'opening' && <Opening key="opening" onDone={() => enter(next())} />}
              {phase === 'setup' && <Setup key="setup" onDone={() => enter(next())} />}
              {phase === 'home' && <Home key="home" />}
              {phase === 'workspace' && project && (
                <Workspace key={`workspace-${project.id}`} onArrived={arrived} />
              )}
            </AnimatePresence>
          </Backdrop>
          <CommandBox />
          <SettingsDialog />
          <NewProjectPage />
        </Safe>
        <Toasts />
      </UiProvider>
    </MotionConfig>
  );
}
