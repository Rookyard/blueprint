import { describe, expect, it } from 'vitest';
import { cameraInto, fitCamera, reveal, scaleCamera } from './view';

const pane = { width: 1000, height: 700 };
const onScreen = (camera: { x: number; y: number; zoom: number }, x: number, y: number) => ({
  x: x * camera.zoom + camera.x,
  y: y * camera.zoom + camera.y,
});

describe('the camera', () => {
  it('centers a small sheet at its real size', () => {
    const camera = fitCamera({ x: 100, y: 50, width: 200, height: 100 }, pane);
    expect(camera.zoom).toBe(1);
    expect(onScreen(camera, 200, 100).x).toBeCloseTo(500);
  });
  it('never makes words too small to read, unless asked to show everything', () => {
    const wide = { x: 0, y: 0, width: 6000, height: 300 };
    const camera = fitCamera(wide, pane);
    expect(camera.zoom).toBeGreaterThan(0.6);
    expect(onScreen(camera, 0, 0).x).toBeGreaterThanOrEqual(0);
    const all = fitCamera(wide, pane, true);
    expect(onScreen(all, 6000, 0).x).toBeLessThanOrEqual(1000);
  });
  it('keeps the box it is about in sight', () => {
    const camera = fitCamera({ x: 0, y: 0, width: 6000, height: 6000 }, pane, false, {
      x: 3000,
      y: 3000,
      width: 200,
      height: 100,
    });
    const middle = onScreen(camera, 3100, 3050);
    expect(middle.x).toBeGreaterThan(200);
    expect(middle.x).toBeLessThan(800);
    expect(middle.y).toBeGreaterThan(100);
    expect(middle.y).toBeLessThan(600);
  });
  it('zooms around the middle and moves only when it has to', () => {
    const camera = { x: 0, y: 0, zoom: 1 };
    const closer = scaleCamera(camera, pane, 2);
    expect(onScreen(closer, 500, 350)).toEqual({ x: 500, y: 350 });
    expect(reveal({ x: 100, y: 100, width: 200, height: 100 }, camera, pane)).toBeNull();
    const moved = reveal({ x: 1200, y: 100, width: 200, height: 100 }, camera, pane);
    expect(moved?.x).toBeLessThan(0);
    expect(cameraInto({ x: 0, y: 0, width: 200, height: 100 }, pane).zoom).toBeGreaterThan(2);
  });
});
