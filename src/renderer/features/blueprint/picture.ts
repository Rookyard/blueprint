/** Saves the sheet that's showing as a file, drawn from the same numbers as the screen. */
import { toastError } from '../../ui';
import { layoutNow } from './arrangements';
import { drawWires } from './Canvas';
import type { Layout } from './model/layout';
import { boundsOf } from './model/layout';
import { CHIP, FOOT, HEAD, PAD, pinWords, ROW, SUB, shortType } from './model/measure';
import type { Scene, SceneBox } from './model/scene';
import { kindWord } from './model/words';
import { kindColor } from './sheet';
import { thickness } from './Wires';

const safe = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const DASH: Record<string, string> = {
  renders: '9 5',
  creates: '9 4 1 4',
  uses: '1 5',
  has: '4 4',
  extends: '4 4',
};
const EDGE = 48;

/** `color` turns `var(--ink)` into the theme's own value, so the file looks right anywhere. */
export function pictureOf(
  scene: Scene,
  layout: Layout,
  title: string,
  color: (value: string) => string,
  font = '',
): { svg: string; width: number; height: number } {
  const bounds = boundsOf(layout.places, layout.sizes);
  const width = Math.ceil(bounds.width + EDGE * 2 + 60);
  const height = Math.ceil(bounds.height + EDGE * 2 + 40);
  const left = bounds.x - EDGE - 30;
  const top = bounds.y - EDGE;
  const counted = !scene.boxes.some((b) => b.look === 'full');
  const ink = color('var(--ink)');
  const quiet = color('var(--ink-3)');
  const paper = color('var(--paper)');
  const wire = color('var(--wire)');
  const parts: string[] = [];
  const cut = (value: string, room: number, size: number) => {
    const most = Math.max(1, Math.floor(room / (size * 0.6)));
    return value.length > most ? `${value.slice(0, most - 1)}…` : value;
  };
  const text = (x: number, y: number, value: string, fill: string, size: number, extra = '', code = true) =>
    parts.push(
      `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" class="${code ? 'c' : 'p'}" ${extra}>${safe(value)}</text>`,
    );

  for (const w of drawWires(scene, layout, new Set())) {
    const dash = counted ? '' : (DASH[w.wire.kind] ?? '');
    const thick = counted ? thickness(w.wire.links.length) : 1.5;
    parts.push(
      `<path d="${w.path}" fill="none" stroke="${wire}" stroke-width="${thick}" stroke-linecap="round"${dash ? ` stroke-dasharray="${dash}"` : ''}${w.wire.likely ? ' opacity=".55"' : ''}/>`,
    );
    if (counted && w.wire.links.length > 1) {
      const label = String(w.wire.links.length);
      const wide = 11 + label.length * 7;
      parts.push(
        `<rect x="${w.middle.x - wide / 2}" y="${w.middle.y - 8.5}" width="${wide}" height="17" rx="4" fill="${paper}" stroke="${wire}"/>`,
      );
      text(w.middle.x, w.middle.y + 4, label, color('var(--ink-2)'), 11, 'text-anchor="middle"', false);
    }
  }
  for (const box of scene.boxes) {
    const at = layout.places.get(box.id);
    const size = layout.sizes.get(box.id);
    if (at && size) drawBox(box, at.x, at.y, size.width, size.height);
  }

  function drawBox(box: SceneBox, x: number, y: number, w: number, h: number) {
    const kind = color(kindColor(box.kind));
    const card = box.outside ? paper : color('var(--card)');
    const line = color('var(--line-2)');
    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="7" fill="${card}" stroke="${line}"/>`);
    if (box.look === 'chip') {
      parts.push(
        `<rect x="${x + 11}" y="${y + CHIP / 2 - 5}" width="7" height="11" rx="1.5" fill="${kind}"/>`,
      );
      text(x + 26, y + CHIP / 2 + 4, cut(box.name, w - 34, 12), color('var(--ink-2)'), 12);
      return;
    }
    if (!box.outside) {
      parts.push(
        `<path d="M${x} ${y + HEAD}v-23a7 7 0 0 1 7 -7h${w - 14}a7 7 0 0 1 7 7v23z" fill="${kind}"/>`,
      );
    } else {
      parts.push(`<rect x="${x + 11}" y="${y + 10}" width="7" height="11" rx="1.5" fill="${kind}"/>`);
    }
    const onHead = box.outside ? ink : color('var(--box-ink)');
    const says = box.look === 'full' ? kindWord(box.kind) : '';
    text(
      x + (box.outside ? 26 : 12),
      y + 20,
      cut(box.name, w - 32 - says.length * 6.5, 13),
      onHead,
      13,
      'font-weight="620"',
    );
    if (says) text(x + w - 10, y + 19.5, says, onHead, 11, 'text-anchor="end"', false);
    text(x + (box.outside ? 11 : 12), y + HEAD + 15, cut(box.where, w - 16, 10), quiet, 11, '', false);
    if (box.usedBy > box.moreIn) {
      parts.push(`<path d="M${x - 5} ${y + 10}l9 5l-9 5z" fill="${kind}"/>`);
    }
    const rowY = (i: number) => y + HEAD + SUB + PAD + i * ROW;
    box.inputs.forEach((pin, i) => {
      if (!pin.more) {
        parts.push(
          `<circle cx="${x}" cy="${rowY(i) + ROW / 2}" r="4" fill="${card}" stroke="${quiet}" stroke-width="1.5"/>`,
        );
      }
      const type = pin.type ? ` ${shortType(pin.type)}` : '';
      parts.push(
        `<text x="${x + 13}" y="${rowY(i) + 15}" font-size="12" class="c" fill="${ink}">${safe(cut(pinWords(pin), 146, 12))}<tspan fill="${quiet}" font-size="11">${safe(type)}</tspan></text>`,
      );
    });
    box.outputs.forEach((pin, i) => {
      const cy = rowY(i) + ROW / 2;
      parts.push(
        `<circle cx="${x + w}" cy="${cy}" r="4" fill="${pin.wired ? kind : card}" stroke="${kind}" stroke-width="1.5"/>`,
      );
      text(
        x + w - 13,
        rowY(i) + 15,
        cut(pinWords(pin), 150, 12),
        pin.wired ? ink : quiet,
        12,
        'text-anchor="end"',
      );
    });
    box.rows.forEach((row, i) => {
      if (row.more) {
        text(x + 12, rowY(i) + 15, `${row.more} more`, quiet, 12, '', false);
        return;
      }
      if (box.look === 'file') {
        parts.push(
          `<rect x="${x + 11}" y="${rowY(i) + 5.5}" width="7" height="11" rx="1.5" fill="${color(kindColor(row.kind))}"/>`,
        );
      }
      const start = box.look === 'file' ? 25 : 11;
      text(x + start, rowY(i) + 15, cut(row.name, w - start - 8, 12), ink, 12);
      const tiles = row.tiles ?? [];
      const wide = tiles.length * 9 + (row.extra ? 24 : 0);
      tiles.forEach((tile, t) => {
        parts.push(
          `<rect x="${x + w - 10 - wide + t * 9}" y="${rowY(i) + 5.5}" width="7" height="11" rx="1.5" fill="${color(kindColor(tile.kind))}"/>`,
        );
      });
      if (row.extra) text(x + w - 11, rowY(i) + 15, `+${row.extra}`, quiet, 10.5, 'text-anchor="end"', false);
    });
    if (box.look === 'full') {
      const footY = y + h - FOOT;
      parts.push(`<path d="M${x} ${footY}h${w}" stroke="${color('var(--line)')}"/>`);
      if (box.returns) {
        text(x + 10, footY + 16, `gives ${shortType(box.returns)}`, quiet, 11);
      }
    }
  }
  const says = `${title}, ${scene.boxes.length} boxes, ${scene.wires.length} wires`;
  text(left + 20, top + height - 18, says, quiet, 12, '', false);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${left} ${top} ${width} ${height}">
<style>${font}text{font-family:'Recursive Variable','Segoe UI',system-ui,sans-serif}.c{font-family:'Recursive Variable','Cascadia Mono',Consolas,monospace;font-variation-settings:'MONO' 1}</style>
<defs><pattern id="dots" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="10" cy="10" r=".7" fill="${color('var(--dot)')}"/></pattern></defs>
<rect x="${left}" y="${top}" width="${width}" height="${height}" fill="${paper}"/>
<rect x="${left}" y="${top}" width="${width}" height="${height}" fill="url(#dots)"/>
${parts.join('\n')}
</svg>`;
  return { svg, width, height };
}

/** Asks the browser what a CSS color comes out as in the current theme. */
function themeColors(): { read: (value: string) => string; done: () => void } {
  const probe = document.createElement('span');
  const home = document.querySelector('[data-wires]')?.closest('[data-place-root]') ?? document.body;
  home.append(probe);
  const known = new Map<string, string>();
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  return {
    read: (value) => {
      let result = known.get(value);
      if (result) return result;
      probe.style.color = value;
      const computed = getComputedStyle(probe).color;
      result = computed;
      if (canvas) {
        canvas.fillStyle = computed;
        canvas.fillRect(0, 0, 1, 1);
        const [red = 0, green = 0, blue = 0] = canvas.getImageData(0, 0, 1, 1).data;
        result = `rgb(${red} ${green} ${blue})`;
      }
      known.set(value, result);
      return result;
    },
    done: () => probe.remove(),
  };
}
async function embeddedFont(): Promise<string> {
  const { default: url } = await import(
    '@fontsource-variable/recursive/files/recursive-latin-full-normal.woff2?url'
  );
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `@font-face{font-family:'Recursive Variable';font-weight:300 1000;src:url(data:font/woff2;base64,${btoa(binary)}) format('woff2-variations')}`;
}

export async function savePicture(
  type: 'png' | 'svg',
  sheet: { scene: Scene; name: string; project: string },
): Promise<void> {
  const layout = layoutNow(sheet.project, sheet.scene);
  if (!layout) return;
  const colors = themeColors();
  try {
    const { svg, width, height } = pictureOf(
      sheet.scene,
      layout,
      sheet.name,
      colors.read,
      await embeddedFont().catch(() => ''),
    );
    const file = new Blob([svg], { type: 'image/svg+xml' });
    download(type === 'svg' ? file : await toPng(svg, width, height), `${sheet.name} blueprint.${type}`);
  } catch (error) {
    toastError(error);
  } finally {
    colors.done();
  }
}
async function toPng(svg: string, width: number, height: number): Promise<Blob> {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const scale = Math.min(2, 12_000 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob
          ? resolve(blob)
          : reject(new Error('The picture is too big to save as PNG. SVG works at any size.')),
      'image/png',
    ),
  );
}
function download(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name.replace(/[\\/:*?"<>|]/g, ' ');
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
