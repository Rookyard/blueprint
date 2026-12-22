import { Tooltip } from 'radix-ui';
import { createRoot } from 'react-dom/client';
import { AboutLayer } from './hover/AboutLayer';
import { setLayer } from './layer-start';
import { AttachDialog } from './write/AttachDialog';
import { WriteDialog } from './write/WriteDialog';

setLayer(() => {
  if (document.getElementById('notes-layer')) return;
  const element = document.createElement('div');
  element.id = 'notes-layer';
  document.body.append(element);
  createRoot(element).render(
    <Tooltip.Provider delayDuration={450} skipDelayDuration={250}>
      <AboutLayer />
      <WriteDialog />
      <AttachDialog />
    </Tooltip.Provider>,
  );
});
