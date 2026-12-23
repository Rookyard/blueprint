import { use, useState } from 'react';
import { PRODUCT } from '../../../shared';
import { api } from '../../api';
import { Logo } from '../../app/Logo';
import { useProject } from '../../state/project';
import { Button, Dialog, toastError } from '../../ui';
import { UpdateRows } from '../updates/public';
import { matches, Row, SearchWords } from './Row';
import css from './Settings.module.css';

/** Written by the packaging script. Without it there's nothing to show, so the row stays away. */
const notices = Object.values(
  import.meta.glob<string>('../../../../resources/THIRD-PARTY-NOTICES.txt', {
    query: '?raw',
    import: 'default',
  }),
)[0];

export function About() {
  const { version, isPreview } = useProject((s) => s.app);
  const words = use(SearchWords);
  const [text, setText] = useState<string | null>(null);
  return (
    <>
      {matches(`${PRODUCT.name} ${PRODUCT.maker} version`, words) && (
        <div className={css.product} data-row="">
          <Logo size={44} />
          <div>
            <p className={`${css.productName} voice`}>{PRODUCT.name}</p>
            <p className={css.help}>
              {isPreview ? 'Preview in a browser, files in memory only' : `Version ${version}`}. Made by{' '}
              {PRODUCT.maker}.
            </p>
          </div>
        </div>
      )}
      <UpdateRows />
      <Row
        label="Source code"
        help={PRODUCT.repository.replace('https://', '')}
        keywords="github open source repository"
      >
        <Button onClick={() => api.app.openExternal(PRODUCT.repository).catch(toastError)}>
          Open in browser
        </Button>
      </Row>
      {notices && (
        <Row
          label="Built with"
          help="The open source work inside, and its licenses."
          keywords="licenses third party"
        >
          <Button onClick={() => notices().then(setText, toastError)}>Read the licenses</Button>
        </Row>
      )}
      <Row
        label="Your code stays here"
        help="Files, notes and the timeline are kept on this computer. Code goes only to the agents you connect."
        keywords="privacy data"
      />
      <Dialog
        open={text !== null}
        onClose={() => setText(null)}
        title="Licenses"
        art="note"
        className={css.licenses}
        actions={<Button onClick={() => setText(null)}>Close</Button>}
      >
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long text needs the keyboard to scroll */}
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for forms */}
        <pre className="selectable" tabIndex={0} role="group" aria-label="The licenses">
          {text}
        </pre>
      </Dialog>
    </>
  );
}
