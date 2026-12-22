import { describe, expect, it } from 'vitest';
import { atlasOf } from './atlas';
import { miniLayout } from './mini';
import { bigGraph, makeGraph } from './testing';

const atlas = atlasOf(
  makeGraph({ 'a.ts': 'top middleOfEverything left right far' }, [
    'top>middleOfEverything',
    'middleOfEverything>left calls 2',
    'middleOfEverything>right calls 3',
    'right>far',
  ]),
);
const inside = (width: number, mini: ReturnType<typeof miniLayout>) =>
  mini.boxes.every((b) => b.x >= 0 && b.x + b.width <= width + 1 && b.y >= 0 && b.width > 30);

describe('the small blueprint', () => {
  it('puts callers left and calls right, in order', () => {
    const mini = miniLayout(atlas, 'a.ts#middleOfEverything', 1, 360);
    const at = new Map(mini.boxes.map((b) => [b.id, b]));
    expect(at.get('a.ts#top')?.step).toBe(-1);
    expect(at.get('a.ts#left')?.y).toBeLessThan(at.get('a.ts#right')?.y ?? 0);
    expect(mini.wires).toHaveLength(3);
    expect(inside(360, mini)).toBe(true);
  });
  it.each([120, 200, 300, 480, 900])('fits a width of %d', (width) => {
    const mini = miniLayout(atlas, 'a.ts#middleOfEverything', 3, width);
    expect(inside(width, mini)).toBe(true);
    expect(mini.boxes.some((b) => b.step === 0)).toBe(true);
  });
  it('counts what it leaves out around a box that everything uses', () => {
    const big = atlasOf(bigGraph(800));
    const hub = 'src/screens/group0/file0.ts#thing3';
    const mini = miniLayout(big, hub, 1, 400);
    expect(mini.boxes.length).toBeLessThan(16);
    expect(mini.more[0]?.count).toBeGreaterThan(3);
  });
  it('shows a box alone when it has no code yet', () => {
    expect(miniLayout(atlas, 'a.ts#new', 2, 300).boxes).toHaveLength(1);
  });
});
