/**
 * Offsets on the printout: the horizontal distance from the work area to a nearby service (one that
 * doesn't cross it), as a PDF distance measurement from the box outline to the service.
 *
 * It is a real measurement markup (see measureAnnot in pdf.ts), calibrated to the sheet's scale, so in
 * Bluebeam, PDF-XChange or Acrobat it can be dragged and its length updates by itself. Its caption sits
 * above the middle of the line, turned to read along it (left to right, or bottom to top). Where it
 * would cover another offset's caption (two services close together, measured from the same spot) or
 * the legend, it moves below the line or along it, using the measurement's caption offset, which
 * editors keep when they redraw it.
 *
 * This module works out where each caption falls, and callouts then keep off them.
 */
import type { XY } from '../cad/types';
import type { Rect } from './callouts';

export const OFFSET_FONT_SIZE = 7;
/** Gap between the line and its caption, pt. */
export const CAPTION_GAP = 1.5;
/** Caption height, pt (the white backing behind the text). */
export const CAPTION_H = OFFSET_FONT_SIZE + 2;

export interface OffsetSpec {
  key: string;
  /** Page points: on the box outline, and on the service. */
  from: XY;
  to: XY;
  /** The measured length as shown, e.g. "0.85 m". */
  text: string;
}

export interface PlacedOffset extends OffsetSpec {
  /** Direction the caption reads in (unit vector, never pointing left): from `from` to `to`, which are swapped if need be. */
  along: XY;
  /** Caption offset from its usual place (centred above the line), pt: along the line, and up from it. */
  co: [number, number];
  /** Centre of the caption. */
  centre: XY;
  /** Caption width and height, pt. */
  w: number;
  h: number;
  /** The caption's four corners (for its white backing). */
  corners: XY[];
  /** Box around the caption on the sheet (for keeping callouts off it). */
  bounds: Rect;
}

/** Length shown on an offset: metres to 2 decimals, as the measuring tools show it. */
export function offsetText(distance: number): string {
  return `${distance.toFixed(2)} m`;
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Where each offset's caption falls, clear of each other and of `keepClear`. Offsets of no length are dropped. */
export function placeOffsets(specs: OffsetSpec[], measure: (t: string) => number, keepClear: Rect[] = []): PlacedOffset[] {
  const out: PlacedOffset[] = [];
  for (const spec of specs) {
    const len = Math.hypot(spec.to[0] - spec.from[0], spec.to[1] - spec.from[1]);
    if (len < 1e-6) continue;
    let s = spec;
    let along: XY = [(s.to[0] - s.from[0]) / len, (s.to[1] - s.from[1]) / len];
    // Keep the text upright: the line runs left to right (or bottom to top), so "above" is the same in every editor.
    if (along[0] < -1e-9 || (Math.abs(along[0]) <= 1e-9 && along[1] < 0)) {
      s = { ...s, from: s.to, to: s.from };
      along = [-along[0], -along[1]];
    }
    along = [along[0] + 0, along[1] + 0]; // no negative zeros
    const up: XY = [-along[1], along[0]];
    const w = measure(s.text) + 3;
    const h = CAPTION_H;
    const mid: XY = [(s.from[0] + s.to[0]) / 2, (s.from[1] + s.to[1]) / 2];
    const at = (co: [number, number]) => {
      const lift = CAPTION_GAP + h / 2 + co[1];
      const centre: XY = [mid[0] + along[0] * co[0] + up[0] * lift, mid[1] + along[1] * co[0] + up[1] * lift];
      const corners: XY[] = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([a, b]) => [centre[0] + ((a * w) / 2) * along[0] + ((b * h) / 2) * up[0], centre[1] + ((a * w) / 2) * along[1] + ((b * h) / 2) * up[1]]);
      const xs = corners.map((c) => c[0]);
      const ys = corners.map((c) => c[1]);
      return { centre, corners, bounds: { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) } };
    };
    // Above the line; else below it; else slid along it either way, above then below.
    const below = -(h + 2 * CAPTION_GAP);
    const step = w + 2;
    const tries: [number, number][] = [[0, 0], [0, below]];
    for (let k = 1; k <= 3; k++) for (const v of [0, below]) for (const side of [1, -1]) tries.push([side * k * step, v]);
    const free = (r: Rect) => !out.some((o) => overlaps(o.bounds, r)) && !keepClear.some((k) => overlaps(k, r));
    const co = tries.find((t) => free(at(t).bounds)) ?? tries[0];
    out.push({ ...s, along, co, w, h, ...at(co) });
  }
  return out;
}
