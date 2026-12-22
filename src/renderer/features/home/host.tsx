/**
 * The project dialogs can open anywhere: on the home screen, and over the IDE from a command. They
 * live in a small tree of their own beside the app, made the first time one is needed.
 */
import { Tooltip } from 'radix-ui';
import { createRoot } from 'react-dom/client';
import { NewProject } from './NewProject';
import { ProjectList } from './ProjectList';
import { useProjects } from './projects';
import { WhereToWork } from './WhereToWork';

function ProjectDialogs() {
  const dialog = useProjects((s) => s.dialog);
  if (!dialog) return null;
  const { show, arrival } = dialog;
  if (show === 'list') return <ProjectList arrival={arrival} />;
  if (show === 'new') return <NewProject arrival={arrival} />;
  return <WhereToWork arrival={arrival} />;
}

let started = false;
useProjects.subscribe(({ dialog }) => {
  if (!dialog || started) return;
  started = true;
  const place = document.createElement('div');
  document.body.append(place);
  // Its own prefix, because two trees would otherwise hand out the same ids to labels and dialogs.
  createRoot(place, { identifierPrefix: 'projects-' }).render(
    <Tooltip.Provider delayDuration={450} skipDelayDuration={250}>
      <ProjectDialogs />
    </Tooltip.Provider>,
  );
});
