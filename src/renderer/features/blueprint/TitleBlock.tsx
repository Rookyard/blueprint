/** The corner of the sheet, like on a paper drawing: what it shows, how much of it, and a small map. */
import { CornersOut, Minus, Plus } from '@phosphor-icons/react';
import { MiniMap, useNodes, useViewport, useViewportStore } from '@xyflow/react';
import { useMemo } from 'react';
import { api } from '../../api';
import { IconButton, toastError } from '../../ui';
import type { LinkKind } from './model/atlas';
import { count, type Scene } from './model/scene';
import { verb } from './model/words';
import { kindColor } from './sheet';
import css from './TitleBlock.module.css';
import { WireSample } from './Wires';

interface Props {
  scene: Scene;
  title: string;
  onZoom: (factor: number) => void;
  onFit: () => void;
  onList: () => void;
}
const DRAWN_WITH = 'https://reactflow.dev';
const ORDER: LinkKind[] = ['calls', 'renders', 'creates', 'uses', 'extends', 'has'];

/** Some of the sheet is out of sight at this size. Then the small map helps, and the words are in the way. */
function useCut(): boolean {
  const nodes = useNodes();
  const sheet = useMemo(() => {
    const left = Math.min(...nodes.map((n) => n.position.x));
    const top = Math.min(...nodes.map((n) => n.position.y));
    return {
      width: Math.max(...nodes.map((n) => n.position.x + (n.width ?? 0))) - left,
      height: Math.max(...nodes.map((n) => n.position.y + (n.height ?? 0))) - top,
    };
  }, [nodes]);
  return useViewportStore(
    ({ transform: [, , zoom], width, height }) => sheet.width * zoom > width || sheet.height * zoom > height,
  );
}

export function TitleBlock({ scene, title, onZoom, onFit, onList }: Props) {
  const { zoom } = useViewport();
  const cut = useCut();
  const detailed = scene.boxes.some((b) => b.look === 'full');
  const kinds = detailed ? ORDER.filter((k) => scene.wires.some((w) => w.kind === k)) : [];
  const minor = scene.wires.filter((w) => w.minor).length;
  const likely = detailed && scene.wires.some((w) => w.likely);
  return (
    <>
      <div className={css.zoom} role="toolbar" aria-label="Zoom">
        <IconButton
          icon={Minus}
          label="Zoom out"
          keys="-"
          size="s"
          tooltipSide="top"
          onClick={() => onZoom(0.8)}
        />
        <output aria-label="Zoom">{Math.round(zoom * 100)}%</output>
        <IconButton
          icon={Plus}
          label="Zoom in"
          keys="+"
          size="s"
          tooltipSide="top"
          onClick={() => onZoom(1.25)}
        />
        <IconButton
          icon={CornersOut}
          label="Fit to screen"
          keys="0"
          size="s"
          tooltipSide="top"
          onClick={onFit}
        />
      </div>
      {kinds.length > 0 && (
        <ul className={css.key} aria-label="What the lines mean">
          {kinds.map((kind) => (
            <li key={kind}>
              <WireSample kind={kind} />
              {verb(kind)}
            </li>
          ))}
          {likely && <li className={css.likely}>lighter: probably</li>}
        </ul>
      )}
      <div className={css.block} data-cut={(cut && scene.hidden === 0) || undefined}>
        <div className={css.rows}>
          <MiniMap
            className={css.map}
            pannable
            zoomable
            ariaLabel="Small map of this sheet"
            nodeColor={(n) => kindColor((n.data.box as Scene['boxes'][number]).tint)}
            nodeBorderRadius={12}
            bgColor="transparent"
            maskColor="var(--map-shade)"
            style={{ width: 132, height: cut || scene.hidden > 0 ? 84 : 64 }}
          />
          <dl>
            <dt className="visually-hidden">Sheet</dt>
            <dd className={css.title} title={title}>
              {title}
            </dd>
            <dd>{count(scene.boxes.length, 'box', 'boxes')}</dd>
            <dd data-spare title={minor > 0 ? 'Point at a box to see all of its wires' : undefined}>
              {minor > 0
                ? `${scene.wires.length - minor} of ${count(scene.wires.length, 'wire')}`
                : count(scene.wires.length, 'wire')}
            </dd>
            {scene.hidden > 0 && (
              <dd>
                <button type="button" onClick={onList} title="See them all in the list">
                  {scene.hidden} not shown
                </button>
              </dd>
            )}
          </dl>
        </div>
        <a
          href={DRAWN_WITH}
          onClick={(e) => {
            e.preventDefault();
            api.app.openExternal(DRAWN_WITH).catch(toastError);
          }}
        >
          Drawn with React Flow
        </a>
      </div>
    </>
  );
}
