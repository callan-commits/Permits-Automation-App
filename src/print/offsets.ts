/**
 * Offset dimensions on the printout: the horizontal distance from the work area to a nearby service
 * (one that doesn't cross it), drawn as a dimension line from the box outline to the service, with an
 * editable label such as "0.85 m".
 *
 * The label goes where it is easiest to read and least in the way, trying in turn:
 *   1. just inside the work area, in line with the dimension (callouts sit outside the work area, so
 *      this is usually free);
 *   2. beside the dimension line, either side of its middle;
 *   3. beyond the service, in line with the dimension;
 *   4. inside the work area again, slid along its edge (for offsets bunched together).
 * A spot is used only if the label stays on the map and clear of other labels, the legend, the north
 * arrow and the scale bar. Labels are kept horizontal on the sheet so they read easily.
 */
import type { XY } from '../cad/types';
import { pointInPolygon } from '../analysis/geometry';
import type { Rect } from './callouts';

export const OFFSET_FONT_SIZE = 7.5;
const PAD_X = 3;
const LABEL_H = 11;
/** Gap between a label and the line it labels, pt. */
const GAP = 2.5;

export interface OffsetSpec {
  key: string;
  /** Page points: on the box outline, and on the service. */
  from: XY;
  to: XY;
  /** Label text, e.g. "0.85 m". */
  text: string;
}

export interface PlacedOffset extends OffsetSpec {
  label: Rect;
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (a: Rect, f: Rect) => a.x >= f.x && a.y >= f.y && a.x + a.w <= f.x + f.w && a.y + a.h <= f.y + f.h;

/** Text of an offset label: the distance in metres to 2 decimals. */
export function offsetText(distance: number): string {
  return `${distance.toFixed(2)} m`;
}

export function layoutOffsets(specs: OffsetSpec[], frame: Rect, measure: (t: string) => number, keepClear: Rect[] = [], workArea: XY[] = []): PlacedOffset[] {
  const inArea = (r: Rect) =>
    workArea.length > 3 && [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]].every((c) => pointInPolygon(c as XY, workArea));
  const placed: PlacedOffset[] = [];
  // Shortest first: they have the least room, so they choose first.
  const order = [...specs].sort((a, b) => Math.hypot(a.to[0] - a.from[0], a.to[1] - a.from[1]) - Math.hypot(b.to[0] - b.from[0], b.to[1] - b.from[1]));
  for (const s of order) {
    const len = Math.hypot(s.to[0] - s.from[0], s.to[1] - s.from[1]);
    if (len < 1e-6) continue;
    const u: XY = [(s.to[0] - s.from[0]) / len, (s.to[1] - s.from[1]) / len];
    const n: XY = [-u[1], u[0]];
    const w = measure(s.text) + 2 * PAD_X;
    const h = LABEL_H;
    // Half the label's extent along a direction.
    const along = (d: XY) => (w / 2) * Math.abs(d[0]) + (h / 2) * Math.abs(d[1]);
    const mid: XY = [(s.from[0] + s.to[0]) / 2, (s.from[1] + s.to[1]) / 2];
    const at = (c: XY): Rect => ({ x: c[0] - w / 2, y: c[1] - h / 2, w, h });
    const candidates: Rect[] = [];
    const eu = along(u) + GAP;
    const en = along(n) + GAP;
    // Best: just inside the work area at the start of the line, centred on it or beside it, wholly inside.
    const start: XY = [s.from[0] - u[0] * eu, s.from[1] - u[1] * eu];
    for (const shift of [0, 1, -1]) {
      const r = at([start[0] + shift * en * n[0], start[1] + shift * en * n[1]]);
      if (inArea(r)) candidates.push(r);
    }
    candidates.push(at(start));
    for (const side of [1, -1]) candidates.push(at([mid[0] + side * n[0] * en, mid[1] + side * n[1] * en]));
    candidates.push(at([s.to[0] + u[0] * eu, s.to[1] + u[1] * eu]));
    // Then, if those are taken: inside the work area, slid along its edge, a row at a time deeper in.
    const sideStep = along(n) * 2 + GAP;
    for (let row = 0; row < 4; row++) {
      const depth = eu + row * (along(u) * 2 + GAP);
      for (let k = 1; k <= 6; k++)
        for (const side of [1, -1]) {
          candidates.push(at([s.from[0] - u[0] * depth + side * k * sideStep * n[0], s.from[1] - u[1] * depth + side * k * sideStep * n[1]]));
        }
      if (row < 3) candidates.push(at([s.from[0] - u[0] * (depth + along(u) * 2 + GAP), s.from[1] - u[1] * (depth + along(u) * 2 + GAP)]));
    }
    const free = (r: Rect) => inside(r, frame) && !placed.some((p) => overlaps(p.label, r)) && !keepClear.some((k) => overlaps(k, r));
    const label = candidates.find(free) ?? candidates[0];
    placed.push({ ...s, label });
  }
  // Back in the order given.
  return specs.map((s) => placed.find((p) => p.key === s.key)).filter((p): p is PlacedOffset => Boolean(p));
}
