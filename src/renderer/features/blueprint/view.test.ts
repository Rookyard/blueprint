import { describe, expect, it } from 'vitest';
import { besideBox, cameraInto, fitCamera, reveal, scaleCamera } from './view';

const pane = { width: 1000, height: 700 };
const onScreen = (camera: { x: number; y: number; zoom: number }, x: number, y: number) => ({
  x: x * camera.zoom + camera.x,
  y: y * camera.zoom + camera.y,
});

describe('the camera', () => {
  it('centers a small sheet, a little larger when there is room', () => {
    const camera = fitCamera({ x: 100, y: 50, width: 200, height: 100 }, pane);
    expect(camera.zoom).toBe(1.2);
    expect(onScreen(camera, 200, 100).x).toBeCloseTo(500);
  });
  it('never makes words too small to read, unless asked to show everything', () => {
    const wide = { x: 0, y: 0, width: 6000, height: 300 };
    const camera = fitCamera(wide, pane);
    // The small print in a box is 11px: at this size it's still 9.
    expect(camera.zoom).toBeGreaterThanOrEqual(0.8);
    expect(onScreen(camera, 0, 0).x).toBeGreaterThanOrEqual(0);
    const all = fitCamera(wide, pane, true);
    expect(onScreen(all, 6000, 0).x).toBeLessThanOrEqual(1000);
  });
  it('shows all of a sheet that nearly fits', () => {
    const camera = fitCamera({ x: 0, y: 0, width: 1240, height: 300 }, pane);
    expect(camera.zoom).toBeGreaterThanOrEqual(0.7);
    expect(onScreen(camera, 1240, 0).x).toBeLessThanOrEqual(1000);
  });
  it('opens a small project whole in a small window', () => {
    // The practice project, about as wide as a small project gets, beside a chat in a 1152px window.
    const practice = { x: 0, y: 0, width: 720, height: 540 };
    const beside = { width: 520, height: 640 };
    const camera = fitCamera(practice, beside);
    expect(onScreen(camera, 0, 0).x).toBeGreaterThanOrEqual(0);
    expect(onScreen(camera, 720, 0).x).toBeLessThanOrEqual(520);
    // The names on boxes are 13px, and stay about 9.
    expect(camera.zoom * 13).toBeGreaterThan(8.5);
    // A little more room never makes it smaller.
    const zooms = [520, 560, 600, 640, 700, 800].map(
      (width) => fitCamera(practice, { ...beside, width }).zoom,
    );
    expect([...zooms].sort((a, b) => a - b)).toEqual(zooms);
  });
  it('cuts a small project between its boxes when it has to cut', () => {
    const practice = { x: 0, y: 0, width: 720, height: 540 };
    const boxes = [
      { x: 0, y: 200, width: 176, height: 110 },
      { x: 255, y: 0, width: 176, height: 150 },
      { x: 509, y: 90, width: 210, height: 90 },
      { x: 509, y: 210, width: 176, height: 190 },
    ];
    const beside = { width: 440, height: 520 };
    // At the usual size, a few pixels of the last two would stand at the edge.
    const plain = fitCamera(practice, beside);
    expect(onScreen(plain, 509, 0).x).toBeLessThan(440);
    const camera = fitCamera(practice, beside, false, undefined, boxes);
    expect(onScreen(camera, 509, 0).x).toBeGreaterThanOrEqual(440);
    expect(onScreen(camera, 431, 0).x).toBeLessThan(440);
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
  it('keeps every small button of a picked box in sight', () => {
    const camera = { x: 0, y: 0, zoom: 1 };
    const tools = { width: 200, height: 32 };
    const box = { x: 100, y: 100, width: 180, height: 90 };
    expect(besideBox(box, camera, pane, tools)).toEqual({ x: 100, y: 198 });
    // A box at the right edge of a narrow pane.
    expect(besideBox({ ...box, x: 170 }, camera, { width: 320, height: 550 }, tools).x).toBe(112);
    // A box at the bottom gets them above it.
    expect(besideBox({ ...box, y: 580 }, camera, pane, tools).y).toBe(540);
    // One taller than the pane gets them on top of itself.
    const tall = besideBox({ ...box, y: -50, height: 900 }, camera, pane, tools);
    expect(tall.y).toBeGreaterThan(0);
    expect(tall.y + tools.height).toBeLessThan(pane.height);
    // They leave together with the box.
    expect(besideBox({ ...box, x: -400 }, camera, pane, tools).x).toBe(-400);
  });
});
