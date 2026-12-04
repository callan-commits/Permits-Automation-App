/**
 * Offsets on the printout: the horizontal distance from the work area to a nearby service (one that
 * doesn't cross it), as a PDF distance measurement from the box outline to the service.
 *
 * It is a real measurement markup (see measureAnnot in pdf.ts), calibrated to the sheet's scale, so in
 * Bluebeam, PDF-XChange or Acrobat it can be dragged and its length updates by itself. It is drawn the
 * way those editors draw their own: all black, no backgrounds or outlines; the length sits beside the
 * line on a connector (a short leg out from the line's middle, then an underline beneath the text),
 * turned to read along the line. Line, arrows, connector and text are one markup and move together.
 *
 * This module works out where each length text goes: beside the line, on whichever side and in whichever
 * direction keeps it clear of the other offsets' text and the legend. Callouts then keep off them.
 */
import type { XY } from '../cad/types';
import type { Rect } from './callouts';

export const OFFSET_FONT_SIZE = 7;
/** Height of the length text above its underline, pt. */
export const CAPTION_H = OFFSET_FONT_SIZE + 1.5;
/** Shortest connector leg from the line to the underline, pt. */
export const LEAD = 7;

export interface OffsetSpec {
  key: string;
  /** Page points: on the box outline, and on the service. */
  from: XY;
  to: XY;
  /** The measured length as shown, e.g. "0.85 m". */
  text: string;
}

export interface PlacedOffset extends OffsetSpec {
  /** Direction the text reads in (unit vector, never pointing left): from `from` to `to`, swapped if need be. */
  along: XY;
  /** Left of `along`: the text's "up". */
  up: XY;
  /** Middle of the line, where the connector starts. */
  mid: XY;
  /** Connector leg: distance from the line to the underline, pt (negative: on the other side). */
  lead: number;
  /** Where the text starts along the underline, relative to the end of the leg, pt (0, or −w to end there). */
  start: number;
  /** Text width (the underline's length) and height, pt. */
  w: number;
  h: number;
  /** Caption offset as PDF editors read it (/CO): along the line from its middle, and up from it, pt. */
  co: [number, number];
  /** The text's four corners. */
  corners: XY[];
  /** Box around the text on the sheet (for keeping callouts and other text off it). */
  bounds: Rect;
}

/** Length shown on an offset: metres to 2 decimals, as the measuring tools show it. */
export function offsetText(distance: number): string {
  return `${distance.toFixed(2)} m`;
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Where each offset's length text goes, clear of each other and of `keepClear`. Offsets of no length are dropped. */
export function placeOffsets(specs: OffsetSpec[], measure: (t: string) => number, keepClear: Rect[] = []): PlacedOffset[] {
  const out: PlacedOffset[] = [];
  for (const spec of specs) {
    const len = Math.hypot(spec.to[0] - spec.from[0], spec.to[1] - spec.from[1]);
    if (len < 1e-6) continue;
    let s = spec;
    let along: XY = [(s.to[0] - s.from[0]) / len, (s.to[1] - s.from[1]) / len];
    // Keep the text upright: the line runs left to right (or bottom to top), so "up" is the same in every editor.
    if (along[0] < -1e-9 || (Math.abs(along[0]) <= 1e-9 && along[1] < 0)) {
      s = { ...s, from: s.to, to: s.from };
      along = [-along[0], -along[1]];
    }
    along = [along[0] + 0, along[1] + 0]; // no negative zeros
    const up: XY = [-along[1] + 0, along[0] + 0];
    const w = measure(s.text) + 1;
    const h = CAPTION_H;
    const mid: XY = [(s.from[0] + s.to[0]) / 2, (s.from[1] + s.to[1]) / 2];
    const at = (lead: number, start: number) => {
      // The underline runs from `start` to `start + w` along the text, `lead` up from the line.
      const base: XY = [mid[0] + up[0] * lead + along[0] * start, mid[1] + up[1] * lead + along[1] * start];
      const corners: XY[] = [
        [0, 0],
        [w, 0],
        [w, h],
        [0, h],
      ].map(([a, b]) => [base[0] + along[0] * a + up[0] * b, base[1] + along[1] * a + up[1] * b]);
      const xs = corners.map((c) => c[0]);
      const ys = corners.map((c) => c[1]);
      return { corners, bounds: { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) } };
    };
    // Above the line with the text running on from the connector; else running back from it; else
    // below the line (the text still above its underline); then the same with a longer leg.
    const tries: [number, number][] = [];
    for (const extra of [0, 10, 20]) for (const lead of [LEAD + extra, -(LEAD + h + extra)]) for (const start of [0, -w]) tries.push([lead, start]);
    const free = (r: Rect) => !out.some((o) => overlaps(o.bounds, r)) && !keepClear.some((k) => overlaps(k, r));
    const [lead, start] = tries.find(([l, st]) => free(at(l, st).bounds)) ?? tries[0];
    // The text's centre relative to the line's middle, which is what /CO gives.
    out.push({ ...s, along, up, mid, lead, start, w, h, co: [start + w / 2, lead + h / 2], ...at(lead, start) });
  }
  return out;
}
