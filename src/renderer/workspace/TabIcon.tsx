import { fileIcon } from '../features/files/public';
import { viewType } from './registry';
import { pathOfTab, type Tab } from './store';

/** A file's own icon, or the icon of the view. */
export function TabIcon({ tab, size = 16 }: { tab: Pick<Tab, 'type' | 'params'>; size?: number }) {
  const path = pathOfTab(tab);
  const Glyph = tab.type === 'editor' && path ? fileIcon(path) : viewType(tab.type)?.icon;
  return Glyph ? <Glyph size={size} aria-hidden="true" /> : null;
}
