/** v0. Owned by the `editor` area. */
import { FileCode } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { baseName, type ProjectPath } from '../../../shared';
import { api } from '../../api';
import { registerView, type ViewProps } from '../../workspace/registry';

export interface EditorParams {
  path: ProjectPath;
}
function Editor({ params }: ViewProps<EditorParams>) {
  const [text, setText] = useState('');
  useEffect(() => {
    void api.files.read(params.path).then((file) => setText(file.text ?? ''));
  }, [params.path]);
  return (
    <pre className="selectable" style={{ height: '100%', overflow: 'auto', margin: 0, padding: 16 }}>
      {text}
    </pre>
  );
}
registerView<EditorParams>({
  type: 'editor',
  icon: FileCode,
  title: (p) => baseName(p.path),
  key: (p) => p.path,
  component: Editor,
});
