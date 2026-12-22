/** Where features plug their screens and commands into the app. Nothing here knows any of them. */
import type { Icon } from '@phosphor-icons/react';
import type { ComponentType } from 'react';

// biome-ignore lint/suspicious/noExplicitAny: each view knows its own params, the registry doesn't
type AnyParams = any;

export interface ViewProps<P> {
  params: P;
  tabId: string;
  /** The tab is showing. Hidden tabs stay mounted, so stop timers and drawing when false. */
  visible: boolean;
}
export interface ViewType<P = AnyParams> {
  type: string;
  icon: Icon;
  title: (params: P) => string;
  /** Two opens with the same key share one tab. */
  key: (params: P) => string;
  component: ComponentType<ViewProps<P>>;
  /** What it comes back with the next time the app starts. Left out, that's whatever it had. */
  comesBackWith?: P;
  /** Shown as an icon tile at the top of the sidebar, in this order. */
  tile?: { order: number; params: P; label: string };
}
export interface PanelType {
  id: string;
  side: 'right' | 'bottom';
  title: string;
  icon: Icon;
  order: number;
  component: ComponentType<{ visible: boolean }>;
  /** Small count or dot on the panel's button. */
  useBadge?: () => number;
}
export interface Command {
  id: string;
  title: string;
  /** Section in the command box: "File", "View", "Agents"... */
  group: string;
  /** `Ctrl+Shift+P`. On a Mac, Ctrl reads as Cmd. */
  keys?: string;
  icon?: Icon;
  run: () => void | Promise<void>;
  when?: () => boolean;
  /**
   * Its keys work even while the code editor or the terminal has the keyboard.
   * Only for getting around the app: these keys are lost to whatever has the focus.
   */
  anywhere?: boolean;
  /** Also works on the home screen, with no project open. */
  home?: boolean;
  /** Runs again and again while the keys are held. */
  repeats?: boolean;
}
export interface SettingsSection {
  id: string;
  title: string;
  order: number;
  icon: Icon;
  component: ComponentType;
  /** Words people may search for. */
  keywords?: string;
}

const views = new Map<string, ViewType>();
const panels = new Map<string, PanelType>();
const commands = new Map<string, Command>();
const sections = new Map<string, SettingsSection>();

export const registerView = <P>(view: ViewType<P>) => void views.set(view.type, view);
export const registerPanel = (panel: PanelType) => void panels.set(panel.id, panel);
export const registerCommands = (...list: Command[]) => {
  for (const command of list) commands.set(command.id, command);
  for (const listener of listeners) listener();
};
const listeners = new Set<() => void>();
/** Some features bring their commands a little later. */
export function onNewCommands(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const registerSettings = (section: SettingsSection) => void sections.set(section.id, section);

export const viewType = (type: string) => views.get(type);
export const allTiles = () =>
  [...views.values()].filter((v) => v.tile).sort((a, b) => (a.tile?.order ?? 0) - (b.tile?.order ?? 0));
export const allPanels = (side: PanelType['side']) =>
  [...panels.values()].filter((p) => p.side === side).sort((a, b) => a.order - b.order);
export const allCommands = () => [...commands.values()];
export const commandById = (id: string) => commands.get(id);
export const allSettings = () => [...sections.values()].sort((a, b) => a.order - b.order);
