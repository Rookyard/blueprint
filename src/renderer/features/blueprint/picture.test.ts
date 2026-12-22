// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { atlasOf } from './model/atlas';
import { arrange } from './model/layout';
import { buildScene } from './model/scene';
import type { Scope } from './model/scope';
import { makeGraph } from './model/testing';
import { pictureOf } from './picture';

describe('a saved picture', () => {
  const graph = makeGraph({ 'src/a/x.ts': 'first second:component', 'src/b/y.ts': 'third KEY:value' }, [
    'first>second renders 3',
    'first>third uses 4',
    'first>first calls 5',
  ]);
  const first = graph.symbols['src/a/x.ts#first'];
  if (first) first.returns = 'Map<string, "a & b">';
  const scopes: Scope[] = [
    { at: 'project' },
    { at: 'area', area: 'area:src/a' },
    { at: 'file', path: 'src/a/x.ts' },
    { at: 'box', id: 'src/a/x.ts#first' },
  ];
  it.each(scopes)('is a complete drawing: $at', (scope) => {
    const scene = buildScene(atlasOf(graph), scope);
    const { svg, width, height } = pictureOf(scene, arrange(scene), 'A <title> & more', () => 'red');
    expect(svg).not.toMatch(/NaN|undefined|var\(/);
    expect(svg).toContain('A &lt;title&gt; &amp; more');
    expect(svg.replace(/&(amp|lt|gt|quot);/g, '')).not.toContain('&');
    for (const box of scene.boxes) expect(svg).toContain(`>${box.name}<`);
    expect(width).toBeGreaterThan(100);
    expect(height).toBeGreaterThan(100);
  });
});
