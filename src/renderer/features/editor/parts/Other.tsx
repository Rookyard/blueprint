/** Files that aren't text: pictures, programs, very big files, and files that aren't there. */
import { ArrowsIn, ArrowsOut, FolderOpen } from '@phosphor-icons/react';
import { useState } from 'react';
import { baseName, type ProjectPath } from '../../../../shared';
import { api } from '../../../api';
import { useProject } from '../../../state/project';
import { Button, IconButton, toastError } from '../../../ui';
import { closeTab } from '../../../workspace/store';
import type { BufferInfo } from '../buffers';
import css from './Editor.module.css';

const sizes = ['bytes', 'KB', 'MB', 'GB'];
export function saySize(bytes: number): string {
  let step = 0;
  let size = bytes;
  while (size >= 1024 && step < sizes.length - 1) {
    size /= 1024;
    step++;
  }
  return `${size.toLocaleString(undefined, { maximumFractionDigits: step === 0 ? 0 : 1 })} ${sizes[step]}`;
}

function ShowInExplorer({ path }: { path: ProjectPath }) {
  const isPreview = useProject((s) => s.app.isPreview);
  // The browser preview has no folder to show.
  if (isPreview) return null;
  return (
    <Button icon={FolderOpen} onClick={() => void api.app.revealInFolder(path).catch(toastError)}>
      Show in Explorer
    </Button>
  );
}

export function Picture({ path, source, size }: { path: ProjectPath; source: string; size: number }) {
  const [real, setReal] = useState(false);
  const [dimensions, setDimensions] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  if (broken) {
    return (
      <Plain
        title={`${baseName(path)} can't be shown`}
        text="The picture is damaged, or not finished being written."
      >
        <ShowInExplorer path={path} />
      </Plain>
    );
  }
  return (
    <div className={css.picture}>
      <div className={css.pictureStage} data-real={real}>
        <img
          src={source}
          alt={baseName(path)}
          draggable={false}
          onLoad={(e) => setDimensions(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)}
          onError={() => setBroken(true)}
        />
      </div>
      <footer className={css.pictureFoot}>
        <span>{dimensions}</span>
        <span>{saySize(size)}</span>
        <IconButton
          icon={real ? ArrowsIn : ArrowsOut}
          label={real ? 'Fit it in the panel' : 'Show its real size'}
          onClick={() => setReal(!real)}
        />
      </footer>
    </div>
  );
}

const Plain = ({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) => (
  <div className={css.plain}>
    <h2>{title}</h2>
    <p>{text}</p>
    <div>{children}</div>
  </div>
);

export function NotText({ path, info, tabId }: { path: ProjectPath; info: BufferInfo; tabId: string }) {
  const name = baseName(path);
  const close = (
    <Button look="quiet" onClick={() => closeTab(tabId)}>
      Close it
    </Button>
  );
  if (info.status === 'missing') {
    return (
      <Plain
        title={`${name} isn't in the project anymore`}
        text="It was moved, renamed or removed. The timeline may still have it."
      >
        {close}
      </Plain>
    );
  }
  if (info.status === 'failed') {
    return (
      <Plain title={`${name} can't be read`} text={info.problem ?? 'Windows refused to open it.'}>
        <ShowInExplorer path={path} />
        {close}
      </Plain>
    );
  }
  return info.reason === 'too-big' ? (
    <Plain
      title={`${name} is too big to edit here`}
      text={`It's ${saySize(info.size)}. Another program can open it from its folder.`}
    >
      <ShowInExplorer path={path} />
      {close}
    </Plain>
  ) : (
    <Plain
      title={`${name} isn't text`}
      text={`It's ${saySize(info.size)} of data that only a program can read.`}
    >
      <ShowInExplorer path={path} />
      {close}
    </Plain>
  );
}
