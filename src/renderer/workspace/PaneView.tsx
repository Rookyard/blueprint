import { viewType } from './registry';
import { type Pane, useWorkspace } from './store';
import css from './Workspace.module.css';

/** One stage. Hidden tabs stay mounted so nothing is lost when switching. */
export function PaneView({ pane }: { pane: Pane }) {
  const tabs = useWorkspace((s) => s.tabs);
  return (
    <section
      className={css.pane}
      aria-label="Editor area"
      onPointerDownCapture={() => useWorkspace.setState({ activePane: pane.id })}
    >
      {pane.tabs.map((id) => {
        const tab = tabs[id];
        const view = tab && viewType(tab.type);
        if (!tab || !view) return null;
        const visible = pane.active === id;
        return (
          <div key={id} className={css.view} hidden={!visible}>
            <view.component params={tab.params} tabId={id} visible={visible} />
          </div>
        );
      })}
    </section>
  );
}
