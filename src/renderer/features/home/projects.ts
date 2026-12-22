/** Everything a person can do with projects, from the home screen and from inside the IDE. */
import { create } from 'zustand';
import { AppError, type PickFor, type Project, type RecentProject } from '../../../shared';
import { api } from '../../api';
import { settleEverything } from '../../app/closing';
import { usePhase } from '../../app/phase';
import { useProject } from '../../state/project';
import { askPerson, toast, toastError } from '../../ui';
import { togglePanel } from '../../workspace/store';
import { draftMessage } from '../chat/public';

/** What happens once the project is open. */
export interface Arrival {
  /** With the chat open and ready to type in. */
  chat?: boolean;
  /** Words already waiting there. The person sends them. */
  message?: string;
}
interface ProjectsState {
  /** On its way: the folder is being read. */
  opening: { id: string | null; name: string } | null;
  dialog: null | { show: 'list' | 'new' | 'where'; arrival: Arrival };
  /** Someone is holding a file or folder over the window. */
  over: boolean;
}
export const useProjects = create<ProjectsState>(() => ({ opening: null, dialog: null, over: false }));

/** Where the keyboard was before a dialog opened, so it can go back there. */
let cameFrom: HTMLElement | null = null;
function whereKeyboardIs(): HTMLElement | null {
  const now = document.activeElement as HTMLElement | null;
  // A menu is gone by the time the dialog closes. The button that opened it isn't.
  const opener = now?.closest('[role="menu"]')?.getAttribute('aria-labelledby');
  return opener ? document.getElementById(opener) : now;
}
export function showDialog(show: 'list' | 'new' | 'where', arrival: Arrival = {}) {
  if (!useProjects.getState().dialog) cameFrom = whereKeyboardIs();
  useProjects.setState({ dialog: { show, arrival } });
}
export function closeDialog() {
  if (!useProjects.getState().dialog) return;
  useProjects.setState({ dialog: null });
  const back = cameFrom;
  cameFrom = null;
  setTimeout(() => {
    const nowhere = !document.activeElement || document.activeElement === document.body;
    if (nowhere && back?.isConnected) back.focus({ preventScroll: true });
  }, 30);
}

export const lastPartOf = (root: string) => root.split(/[\\/]/).filter(Boolean).at(-1) ?? root;

/** Runs once the workspace is on screen and has put its panels back the way they were. */
function onceInside(run: () => void) {
  const soon = () => requestAnimationFrame(() => requestAnimationFrame(run));
  if (usePhase.getState().phase === 'workspace') return void soon();
  const stop = usePhase.subscribe(({ phase }) => {
    if (phase !== 'workspace') return;
    stop();
    soon();
  });
  // Never leave a listener behind for a project that didn't open after all.
  setTimeout(stop, 10_000);
}
export function arrive({ chat, message }: Arrival) {
  if (!chat && !message) return;
  onceInside(() => {
    togglePanel('right', 'chat', true);
    draftMessage(message ? { text: message } : {});
  });
}

/** One at a time, with unsaved work settled first and every error in plain words. */
async function whileOpening(
  label: { id: string | null; name: string },
  open: () => Promise<Project | null>,
  arrival: Arrival,
): Promise<boolean> {
  if (useProjects.getState().opening) return false;
  if (!(await settleEverything())) return false;
  useProjects.setState({ opening: label });
  try {
    const project = await open();
    if (!project) return false;
    closeDialog();
    arrive(arrival);
    return true;
  } catch (error) {
    toastError(error);
    return false;
  } finally {
    useProjects.setState({ opening: null });
  }
}

/** Opens a folder as a project. Asks first when it's something as big as a whole drive. */
export async function openRoot(
  root: string,
  arrival: Arrival = {},
  label = { id: null as string | null, name: lastPartOf(root) },
): Promise<void> {
  let instead = false;
  await whileOpening(
    label,
    async () => {
      try {
        return await api.projects.open(root);
      } catch (error) {
        if (!(error instanceof AppError) || error.code !== 'too-broad') throw error;
        useProjects.setState({ opening: null });
        const answer = await askPerson({
          title: error.message,
          text: error.hint,
          yes: 'Pick another folder',
          other: 'Open it anyway',
          no: 'Cancel',
        });
        if (answer === 'other') {
          useProjects.setState({ opening: label });
          return api.projects.open(root, { force: true });
        }
        instead = answer === 'yes';
        return null;
      }
    },
    arrival,
  );
  if (instead) await pickAndOpen(arrival);
}

let picking = false;
export async function pick(pickFor: PickFor): Promise<string | null> {
  if (picking) return null;
  picking = true;
  try {
    return await api.projects.pickFolder(pickFor);
  } catch (error) {
    if (error instanceof AppError && error.code === 'preview') {
      toast(error.message, {
        hint: 'The installed app opens any folder.',
        action: { label: 'Open the practice project', run: () => void openPractice() },
      });
    } else toastError(error);
    return null;
  } finally {
    picking = false;
  }
}
export async function pickAndOpen(arrival: Arrival = {}): Promise<void> {
  const root = await pick('open');
  if (root) await openRoot(root, arrival);
}
export async function openPractice(arrival: Arrival = {}): Promise<void> {
  await whileOpening({ id: null, name: 'the practice project' }, () => api.projects.openSample(), arrival);
}
export async function openRecent(project: RecentProject, arrival: Arrival = {}): Promise<void> {
  if (project.id === useProject.getState().current?.id) {
    closeDialog();
    arrive(arrival);
  } else if (project.exists) await openRoot(project.root, arrival, { id: project.id, name: project.name });
  else await findAgain(project, arrival);
}

/** The folder isn't where it was. Offers ways to go on, and says what each one keeps. */
export async function findAgain(project: RecentProject, arrival: Arrival = {}): Promise<void> {
  const drive = project.missing === 'drive';
  const answer = await askPerson({
    title: drive ? `The drive with ${project.name} isn't connected` : `${project.name} isn't where it was`,
    text: drive
      ? `It was in ${project.root}. Connect the drive and try again, or show where it is now.`
      : `It was in ${project.root}. Show where it is now, and its timeline and notes come along.`,
    yes: 'Find the folder',
    other: drive ? 'Try again' : 'Take it off the list',
  });
  if (answer === 'other') {
    if (drive) await openRoot(project.root, arrival, { id: project.id, name: project.name });
    else await takeOff(project);
  }
  if (answer !== 'yes') return;
  const root = await pick('find');
  if (!root) return;
  await whileOpening(
    { id: project.id, name: project.name },
    () => api.projects.relink(project.id, root),
    arrival,
  );
}

export async function takeOff(project: RecentProject): Promise<void> {
  try {
    await api.projects.forget(project.id);
    toast(`${project.name} is off the list`, {
      hint: project.exists ? 'Its folder and everything in it are still where they were.' : undefined,
    });
  } catch (error) {
    toastError(error);
  }
}
export const setPinned = (project: RecentProject, pinned: boolean): Promise<void> =>
  api.projects.pin(project.id, pinned).catch(toastError);
export const showInExplorer = (project: RecentProject): Promise<void> =>
  api.projects.show(project.id).catch(toastError);

/** The project the person was in last, as long as its folder is there. */
export function lastProject(recent: RecentProject[]): RecentProject | undefined {
  return recent
    .filter((p) => p.exists)
    .reduce<RecentProject | undefined>(
      (last, p) => (!last || p.lastOpenedAt > last.lastOpenedAt ? p : last),
      undefined,
    );
}
/** "Chat with your agents": they need a project to work in. */
export async function chatWithAgents(): Promise<void> {
  const last = lastProject(useProject.getState().recent);
  if (last) await openRecent(last, { chat: true });
  else showDialog('where', { chat: true });
}
