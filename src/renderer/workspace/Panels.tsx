/** The card on the right and the one at the bottom. Panels stay alive while they're out of sight. */
import { useEffect, useMemo, useState } from 'react';
import { allPanels, type PanelType } from './registry';
import { Safe } from './Safe';
import { useWorkspace } from './store';
import css from './Workspace.module.css';

export function Panels({ side, open }: { side: PanelType['side']; open: boolean }) {
  const chosen = useWorkspace((s) => s[side].panel);
  const panels = useMemo(() => allPanels(side), [side]);
  const [visited, setVisited] = useState<string[]>([]);
  useEffect(() => {
    if (open) setVisited((old) => (old.includes(chosen) ? old : [...old, chosen]));
  }, [open, chosen]);
  // A panel that was saved by name may be gone in a newer version.
  const showing = panels.some((p) => p.id === chosen) ? chosen : panels[0]?.id;
  return panels.map((panel) => {
    const visible = open && panel.id === showing;
    if (!visible && !visited.includes(panel.id)) return null;
    return (
      <section key={panel.id} className={css.panel} aria-label={panel.title} hidden={!visible}>
        <Safe name={panel.title}>
          <panel.component visible={visible} />
        </Safe>
      </section>
    );
  });
}
