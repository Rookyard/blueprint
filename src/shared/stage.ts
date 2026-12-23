/**
 * What the film of the very first start and the desktop say to each other. The film has a window of its
 * own that covers the whole screen. It can't call anything else.
 */
import type { Settings } from './contracts/settings';

export interface StageInfo {
  /** The size of the screen it covers, in the system's own units. */
  screen: { width: number; height: number };
  /** Where the app's window stands on that screen, in the same units, and how round its corners are. */
  window: { x: number; y: number; width: number; height: number; corner: number };
  appearance: Pick<Settings['appearance'], 'theme' | 'hours' | 'motion' | 'liveArt'>;
}
/**
 * `playing`: it's there. `covered`: nothing of the desktop can be seen, so the app's window can come up
 * behind it. `landing`: the window will be seen in a moment. `gone`: the last dot left the screen.
 */
export const STAGE_NEWS = ['playing', 'covered', 'landing', 'gone'] as const;
export type StageNews = (typeof STAGE_NEWS)[number];

export interface StageBridge {
  info(): Promise<StageInfo>;
  tell(news: StageNews): void;
  /** `ready`: the app behind it can take over. `skip`: go to the end now. */
  on(listener: (word: 'ready' | 'skip') => void): void;
}
