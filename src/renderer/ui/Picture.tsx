import css from './Picture.module.css';
import { type PictureName, picture } from './pictures';

/** A picture made of dots. Decoration only: the words beside it say the same. */
export function Picture({ name, dot = 3 }: { name: PictureName; dot?: number }) {
  const { width, height, ink, middle, paper } = picture(name);
  return (
    <svg
      className={css.picture}
      width={width * dot}
      height={height * dot}
      viewBox={`0 0 ${width} ${height}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {middle && <path className={css.middle} d={middle} />}
      {paper && <path className={css.paper} d={paper} />}
      <path className={css.ink} d={ink} />
    </svg>
  );
}
