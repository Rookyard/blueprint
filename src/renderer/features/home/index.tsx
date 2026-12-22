/** v0. Owned by the `home` area. */
import { ChatCircle, FolderOpen } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { useEffect } from 'react';
import { api } from '../../api';
import { useBackdrop } from '../../app/Backdrop';
import { useProject } from '../../state/project';
import { useSettings } from '../../state/settings';
import { Button, toastError } from '../../ui';
import css from './Home.module.css';

export function Home() {
  const name = useSettings((s) => s.name);
  const recent = useProject((s) => s.recent);
  const { setProjects } = useBackdrop();
  useEffect(() => {
    setProjects(recent.map((p, i) => ({ id: p.id, name: p.name, files: p.fileCount, today: i === 1 || i === 2, pinned: p.pinned, lot: p.exists ? undefined : 'moved' as const })));
  }, [recent, setProjects]);
  const open = async () => {
    const root = await api.projects.pickFolder();
    if (root) await api.projects.open(root);
  };
  return (
    <motion.div className={css.home} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div className={css.words}>
        <h1 className="voice">Good to see you, {name}</h1>
        <div className={css.buttons}>
          <Button look="primary" size="l" icon={FolderOpen} onClick={() => open().catch(toastError)}>
            Open a project
          </Button>
          <Button size="l" icon={ChatCircle} onClick={() => api.projects.openSample().catch(toastError)}>
            Try the practice project
          </Button>
        </div>
      </div>
    </motion.div>
  );
}
