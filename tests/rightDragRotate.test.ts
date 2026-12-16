import { describe, expect, it } from 'vitest';
import { draggedRotation, screenAngle } from '../src/map/rightDragRotate';

const deg = (r: number) => (r * 180) / Math.PI;
const C: [number, number] = [500, 400];

describe('right-drag rotation', () => {
  it('measures screen angles clockwise (y down)', () => {
    expect(deg(screenAngle(C, [600, 400]))).toBeCloseTo(0);
    expect(deg(screenAngle(C, [500, 500]))).toBeCloseTo(90);
  });

  it('turns the map with the pointer: a quarter turn clockwise is +90°', () => {
    expect(deg(draggedRotation(0, C, [600, 400], [500, 500]))).toBeCloseTo(90);
    expect(deg(draggedRotation(0, C, [500, 500], [600, 400]))).toBeCloseTo(-90);
  });

  it('adds to the starting rotation and does not jump across ±180°', () => {
    const start = (170 * Math.PI) / 180;
    // From just above the left of centre to just below it: a small anticlockwise turn.
    expect(deg(draggedRotation(start, C, [400, 399], [400, 401]))).toBeCloseTo(168.9, 1);
  });

  it('rounds to 0.1°, so the rotation box shows the exact angle', () => {
    const r = deg(draggedRotation(0, C, [600, 400], [600, 437]));
    expect(Math.abs(r * 10 - Math.round(r * 10))).toBeLessThan(1e-9);
    expect(r).toBeCloseTo(20.3, 1);
  });
});
