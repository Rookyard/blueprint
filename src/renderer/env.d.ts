/// <reference types="vite/client" />
import type { Bridge } from '../shared';

declare global {
  interface Window {
    /** Set by the preload script in the desktop app. Missing in the browser preview. */
    bridge?: Bridge;
  }
}
