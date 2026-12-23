/**
 * A made-up desktop with the app's window on it, to look at the film of the very first start without
 * taking over anyone's screen. For the preview and for pictures.
 */
import '@fontsource-variable/recursive/full.css';
import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FirstOpening } from '../renderer/features/opening/first/FirstOpening';
import { themeFor } from '../renderer/features/opening/first/theme';
import { defaultSettings, type Settings } from '../shared';

const CORNER = 8;
const BAR = 48;

function Desk({ query }: { query: URLSearchParams }) {
  const [room, setRoom] = useState({ shown: false, film: true });
  const frame = useRef<HTMLIFrameElement>(null);
  const loaded = useRef(false);
  const usual = defaultSettings().appearance;
  const theme = (query.get('theme') ?? 'auto') as Settings['appearance']['theme'];
  const calm = query.get('motion') === 'calm';
  const width = Math.round(Math.min(1440, innerWidth * 0.9));
  const height = Math.round(Math.min(900, (innerHeight - BAR) * 0.92));
  const place = {
    x: Math.round((innerWidth - width) / 2),
    y: Math.round((innerHeight - BAR - height) / 2),
    width,
    height,
    corner: CORNER,
  };
  const inside = new URLSearchParams({ at: 'behind', theme, motion: query.get('motion') ?? '' });
  const window_ = (x: string, y: string, w: string, h: string, bar: string) => (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width: w,
        height: h,
        background: '#f6f4ef',
        borderRadius: 8,
        overflow: 'hidden',
      }}
    >
      <div style={{ height: 34, background: bar }} />
      {[62, 84, 71, 90, 48, 77].map((long) => (
        <div
          key={long}
          style={{
            height: 9,
            width: `${long * 0.8}%`,
            margin: '20px 28px 0',
            background: '#d9d4c8',
            borderRadius: 3,
          }}
        />
      ))}
    </div>
  );
  return (
    <div style={{ position: 'fixed', inset: 0, overflow: 'hidden', background: '#8fa79b' }}>
      <div
        style={{
          position: 'absolute',
          inset: '58% 0 0',
          background: '#6f8a80',
          borderRadius: '60% 40% 0 0 / 30% 22% 0 0',
        }}
      />
      <div
        style={{
          position: 'absolute',
          inset: '72% 0 0',
          background: '#536f68',
          borderRadius: '30% 70% 0 0 / 18% 34% 0 0',
        }}
      />
      {window_('9%', '12%', '38%', '46%', '#c9c3b5')}
      {window_('52%', '24%', '36%', '52%', '#b9c4c9')}
      <div
        style={{
          position: 'absolute',
          inset: `auto 0 0`,
          height: BAR,
          background: '#e9ecea',
          display: 'flex',
          gap: 14,
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        {['#48667a', '#b5734f', '#5d8a63', '#8b6a96', '#c0a14c'].map((color) => (
          <div key={color} style={{ width: 24, height: 24, borderRadius: 6, background: color }} />
        ))}
      </div>
      <iframe
        ref={frame}
        title="The window"
        src={`?${inside}`}
        onLoad={() => {
          loaded.current = true;
        }}
        style={{
          position: 'absolute',
          left: place.x,
          top: place.y,
          width,
          height,
          border: 0,
          borderRadius: CORNER,
          visibility: room.shown ? 'visible' : 'hidden',
        }}
      />
      {room.film && (
        <FirstOpening
          theme={themeFor({ theme, hours: usual.hours }, new Date(), null)}
          calm={calm}
          place={() => place}
          ready={() => loaded.current}
          onCovered={() => setRoom((r) => ({ ...r, shown: true }))}
          onLanding={() => frame.current?.contentWindow?.postMessage('land', '*')}
          onGone={() => setRoom({ shown: true, film: false })}
        />
      )}
    </div>
  );
}

export function showDesk(query: URLSearchParams) {
  const root = document.getElementById('root');
  if (root) createRoot(root).render(<Desk query={query} />);
}
