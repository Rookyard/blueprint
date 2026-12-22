/** Dropping a folder on the home screen opens it. */
import { type DragEvent, useEffect, useRef } from 'react';
import { toast } from '../../ui';
import { openRoot, useProjects } from './projects';

const carriesFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');

export function useDrop() {
  const over = useProjects((s) => s.over);
  // Moving over a child counts as leaving the parent, so count how deep the pointer is.
  const depth = useRef(0);
  const set = (next: boolean) => {
    if (!next) depth.current = 0;
    if (useProjects.getState().over !== next) useProjects.setState({ over: next });
  };
  useEffect(() => () => useProjects.setState({ over: false }), []);

  const bridge = window.bridge;
  // The preview runs in a browser, which never says where a folder is.
  if (!bridge) return { over: false, handlers: {} };
  return {
    over,
    handlers: {
      onDragEnter(event: DragEvent) {
        if (!carriesFiles(event)) return;
        depth.current++;
        set(true);
      },
      onDragLeave(event: DragEvent) {
        if (carriesFiles(event) && --depth.current <= 0) set(false);
      },
      onDragOver(event: DragEvent) {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'link';
      },
      onDrop(event: DragEvent) {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        set(false);
        const items = [...event.dataTransfer.items].filter((item) => item.kind === 'file');
        const folder = items.find((item) => item.webkitGetAsEntry()?.isDirectory)?.getAsFile();
        const root = folder ? bridge.pathOf(folder) : '';
        if (root) void openRoot(root);
        else {
          toast('That is a file, and a project is a folder.', {
            tone: 'problem',
            hint: 'Drop the folder it is in.',
          });
        }
      },
    },
  };
}
