/** v0. Owned by the `files` area. */
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { goTo } from '../../workspace/store';
import css from './Files.module.css';

export function FileOrganizer() {
  const [paths, setPaths] = useState<string[]>([]);
  useEffect(() => {
    const load = () => void api.files.all().then(setPaths);
    load();
    return api.on('files:changed', load);
  }, []);
  return (
    <section className={css.files} aria-label="Files">
      {paths.map((path) => (
        <button key={path} type="button" onClick={() => goTo({ path }, { preview: true })}>
          {path}
        </button>
      ))}
    </section>
  );
}
